/**
 * sync.service.js
 *
 * Upsert helpers for the Eventbrite webhook worker and bulk-sync pipeline.
 *
 * Architecture
 * ────────────
 * Every inbound payload now flows through TWO layers before touching the
 * normalized master collections:
 *
 *   Layer 1 — Raw collections (eb_raw_events / eb_raw_orders / eb_raw_attendees)
 *     Verbatim, immutable copies of exactly what Eventbrite sent.
 *     Written FIRST, before any mapping or normalization.
 *     `syncedAt` is null until the downstream master write succeeds —
 *     making every unprocessed raw doc a self-describing recovery entry.
 *
 *   Layer 2 — Master / CRM collections
 *     MasterEvent, MasterOrder, FanProfile, PlatformTicket.
 *     Written AFTER the raw write commits.
 *     Mappers (mapEventFields, mapOrderFields …) only run here.
 *
 * MasterEvent resolution (upsertEvent)
 * ──────────────────────────────────────
 * Events from the same organiser may appear on multiple platforms under
 * different names. We group them by location + start time rather than by
 * platform ID. Resolution runs in two steps:
 *
 *   1. ExternalEventId lookup — query MasterEvents directly by
 *      (organizationId, platform, externalEventId). If found, this event
 *      has been seen before — update it in place. This is the fast path
 *      and covers ~100% of webhook re-deliveries and re-syncs.
 *
 *   2. Location + time match — query MasterEvents for a record with the same
 *      citySlug and a startUtc within ±MATCH_WINDOW_MINUTES. If found,
 *      update that master and stamp our externalEventId onto it.
 *      If no match, create a new MasterEvent.
 *
 * Recovery pattern
 * ────────────────
 * If a master write fails the raw doc is left with syncedAt: null.
 * A recovery job can replay any pipeline from raw without hitting Eventbrite:
 *
 *   const stale = await EbRawEvent.find({ organizationId, syncedAt: null });
 *   for (const r of stale) await upsertEvent(r.payload, organizationId);
 *
 * FanProfile is the single source of truth for every person (attendee, lead,
 * contact) regardless of source. It is keyed on email within an org.
 *
 * When an Eventbrite attendee arrives we do TWO writes — never one:
 *
 *   1. FanProfile  — upsert by (organizationId + email). This is the CRM
 *      record. Identity fields ($set only if richer), metrics ($inc), and
 *      status are written here. source / status / consent defaults are only
 *      written on INSERT so manual CRM edits are never clobbered by a re-sync.
 *
 *   2. PlatformTicket — upsert by (organizationId + eventId +
 *      externalAttendeeId). This is the thin join table that records exactly
 *      which ticket/check-in belongs to which event. It holds all
 *      platform-specific fields and carries a contact_id FK back to
 *      FanProfile.
 *
 * Orders are written to MasterOrder and also feed FanProfile metrics via $inc.
 *
 * Design rules
 * ────────────
 * • Zero extra HTTP calls — functions work purely from data the caller fetched.
 * • All writes are bulkWrite upserts — idempotent, re-runnable, webhook-safe.
 * • String(eb.id) for every external ID — avoids JS Number overflow on large IDs.
 * • masterEventId / organizationId are always resolved ObjectIds from the caller.
 * • Never clobber CRM-owned fields (source, status, notes, tags) on update.
 * • $inc / $max metrics atomically — never read-modify-write in JS.
 * • Raw write always precedes master write — syncedAt: null is the recovery signal.
 */

import mongoose from "mongoose";
import { Events } from "../../../models/masterEvents.model.js";
import { Order } from "../../../models/masterOrder.model.js";
import { FanProfile } from "../../../models/fanProfile.js";
import { PlatformTicket } from "../models/platfomTickets.model.js";
import { FailureLog } from "../../../models/failureLog.model.js";
import { EbRawEvent, EbRawOrder, EbRawAttendee } from "../models/raw.model.js";

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How far apart two events' start times can be and still be considered the
 * same real-world event during location+time matching.
 *
 * 30 minutes covers common data-entry skew across platforms while being
 * narrow enough to avoid false positives for back-to-back events at the
 * same venue.
 */
const MATCH_WINDOW_MINUTES = 30;
const MATCH_WINDOW_MS = MATCH_WINDOW_MINUTES * 60 * 1000;

// ─────────────────────────────────────────────────────────────────────────────
// Field mappers  (normalization logic)
// ─────────────────────────────────────────────────────────────────────────────

function mapEventFields(eb) {
  // Derive locationType from the Eventbrite payload
  let locationType = "venue";
  if (eb.online_event) locationType = "online";
  else if (!eb.venue_id && !eb.venue) locationType = "tba";

  return {
    name: eb.name?.text ?? eb.name ?? null,
    description: eb.description?.text ?? null,

    // Map into the nested dates sub-document — always UTC, always with timezone
    dates: {
      startUtc:  eb.start?.utc      ? new Date(eb.start.utc)  : null,
      endUtc:    eb.end?.utc        ? new Date(eb.end.utc)     : null,
      timezone:  eb.start?.timezone ?? "UTC",
    },

    status:       eb.status ?? null,
    locationType,

    // Eventbrite doesn't send categories/tags in the base event payload;
    // leave these untouched so manual CRM tags are never clobbered on re-sync.

    // Platform-specific fields that have no normalized home go here
    platformMetadata: {
      url:          eb.url          ?? null,
      capacity:     eb.capacity     ?? null,
      isFree:       eb.is_free      ?? false,
      currency:     eb.currency     ?? null,
      venueName:    eb.venue?.name  ?? null,
      venueAddress: eb.venue?.address?.localized_address_display ?? null,
      ticketClasses: (eb.ticket_classes ?? []).map((tc) => ({
        externalTicketClassId: String(tc.id),
        name:          tc.name,
        free:          tc.free,
        cost:          tc.cost?.value         ?? null,
        currency:      tc.cost?.currency      ?? null,
        quantityTotal: tc.quantity_total      ?? null,
        quantitySold:  tc.quantity_sold       ?? null,
      })),
    },
    // rawData is intentionally omitted — eb_raw_events is the canonical
    // verbatim store. Keeping it here would duplicate data and inflate docs.
  };
}

function mapOrderFields(eb) {
  const fullName = [eb.first_name, eb.last_name].filter(Boolean).join(" ") || null;

  let mappedStatus = "pending";
  if (eb.status === "placed") mappedStatus = "completed";
  if (eb.refunded) mappedStatus = "refunded";

  return {
    customer: {
      name: fullName,
      email: eb.email?.toLowerCase().trim() ?? null,
      phone: null,
    },
    financials: {
      currency: eb.costs?.gross?.currency ?? "USD",
      grossValue: eb.costs?.gross?.value ?? 0,
      platformFee: eb.costs?.eventbrite_fee?.value ?? 0,
      tax: eb.costs?.tax?.value ?? 0,
      netValue: eb.costs?.base_price?.value ?? 0,
    },
    status: mappedStatus,
  };
}

/**
 * Derive an initial FanProfile status from an Eventbrite attendee.
 * Only used in $setOnInsert — never overwrites an existing CRM status.
 */
function ebStatusToFanStatus(eb) {
  if (eb.refunded) return "refund_requested";
  if (eb.cancelled) return "not_interested";
  if (eb.checked_in) return "attended";
  return "booked";
}

// ─────────────────────────────────────────────────────────────────────────────
// MasterEvent resolution helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build a canonical city slug from an Eventbrite venue object.
 *
 * We normalise to "<city>_<country_code>" in lowercase with spaces replaced
 * by underscores. This gives us a stable, platform-agnostic grouping key that
 * survives minor address formatting differences across platforms.
 *
 * For online events (no venue) we return "online".
 *
 * Examples:
 *   { city: "Melbourne", country: "AU" }  →  "melbourne_au"
 *   { city: "New York",  country: "US" }  →  "new_york_us"
 *   null                                  →  "online"
 *
 * @param {object|null} venue  Eventbrite venue object (may be null)
 * @returns {string}
 */
function buildCitySlug(venue) {
  if (!venue) return "online";

  const city    = (venue.address?.city        ?? "").toLowerCase().trim().replace(/\s+/g, "_");
  const country = (venue.address?.country     ?? "").toLowerCase().trim();

  if (!city && !country) return "unknown";
  if (!city)    return country;
  if (!country) return city;

  return `${city}_${country}`;
}

/**
 * Two-step MasterEvent resolution for a single Eventbrite event.
 *
 *   Step 1 — Direct lookup by (organizationId, platform, externalEventId).
 *            Hits the existing unique index. Covers re-syncs and re-deliveries.
 *
 *   Step 2 — Location + time match: query by (organizationId, citySlug,
 *            dates.startUtc ± MATCH_WINDOW_MINUTES). If found, stamp our
 *            externalEventId onto that master so future calls hit step 1.
 *            If no match, create a new MasterEvent.
 *
 * Returns { master, isNew }.
 *
 * @param {object}   ebEvent
 * @param {ObjectId} organizationId
 * @param {object}   normalizedFields  Output of mapEventFields(ebEvent)
 * @param {string}   citySlug          Output of buildCitySlug(ebEvent.venue)
 * @param {Date}     now
 * @returns {{ master: Document, isNew: boolean }}
 */
async function resolveMasterEvent(ebEvent, organizationId, normalizedFields, citySlug, now) {
  const externalEventId = String(ebEvent.id);

  // ── Step 1: Already seen this external event? ─────────────────────────────
  const existing = await Events.findOne({
    organizationId,
    platform: "eventbrite",
    externalEventId,
  }).lean();

  if (existing) {
    console.log(`[Sync] Event ${externalEventId} → existing master ${existing._id}`);
    return { master: existing, isNew: false };
  }

  // ── Step 2a: Location + time match ───────────────────────────────────────
  const startUtc = normalizedFields.dates?.startUtc ?? null;

  if (startUtc) {
    const matched = await Events.findOneAndUpdate(
      {
        organizationId,
        citySlug,
        "dates.startUtc": {
          $gte: new Date(startUtc.getTime() - MATCH_WINDOW_MS),
          $lte: new Date(startUtc.getTime() + MATCH_WINDOW_MS),
        },
        // Only match masters that don't already have an externalEventId for
        // this platform — avoids clobbering a master that belongs to a
        // distinct event that happens to share the same venue and time slot.
        $or: [
          { externalEventId: { $exists: false } },
          { externalEventId: null },
        ],
      },
      { $set: { platform: "eventbrite", externalEventId } },
      { new: true }
    ).lean();

    if (matched) {
      console.log(
        `[Sync] Event ${externalEventId} matched existing master ${matched._id} ` +
        `via location+time (citySlug=${citySlug})`
      );
      return { master: matched, isNew: false };
    }
  }

  // ── Step 2b: Create new MasterEvent ──────────────────────────────────────
  const newMaster = await Events.create({
    ...normalizedFields,
    organizationId,
    platform: "eventbrite",
    externalEventId,
    citySlug,
  });

  console.log(`[Sync] Event ${externalEventId} → new master ${newMaster._id} (citySlug=${citySlug})`);

  return { master: newMaster, isNew: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// upsertEvent
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Three-phase upsert for a single Eventbrite event.
 *
 *   Phase 1 — Write verbatim payload to eb_raw_events (syncedAt: null).
 *   Phase 2 — Resolve MasterEvent (link lookup → time match → create new),
 *             then update the master's normalized fields.
 *   Phase 3 — Stamp syncedAt on the raw doc to mark it fully processed.
 *
 * If Phase 2 throws, the raw doc is left with syncedAt: null and is
 * automatically eligible for recovery replay.
 *
 * @param {object}   ebEvent
 * @param {ObjectId} organizationId
 * @returns {{ doc: Document, isNew: boolean, linkReason: string }}
 */
export async function upsertEvent(ebEvent, organizationId) {
  if (!ebEvent?.id) throw new Error("upsertEvent: ebEvent.id is required");

  const externalId = String(ebEvent.id);
  const now        = new Date();

  // ── Phase 1: Raw write ───────────────────────────────────────────────────
  await EbRawEvent.findOneAndUpdate(
    { organizationId, externalId },
    {
      $set: {
        payload:   ebEvent,
        fetchedAt: now,
        // Reset syncedAt so a partial-failure retry is treated as unprocessed
        syncedAt: null,
      },
    },
    { upsert: true }
  );

  // ── Phase 2: Resolve MasterEvent + update normalized fields ─────────────
  const normalizedFields = mapEventFields(ebEvent);
  const citySlug         = buildCitySlug(ebEvent.venue);

  const { master, isNew } = await resolveMasterEvent(
    ebEvent,
    organizationId,
    normalizedFields,
    citySlug,
    now
  );

  // Always refresh the master's normalized fields — the event may have changed
  // on Eventbrite (name, capacity, dates, etc.) since it was first seen.
  // We skip this on isNew since the fields were just written by Events.create().
  const doc = isNew
    ? master
    : await Events.findByIdAndUpdate(
        master._id,
        { $set: { ...normalizedFields, citySlug, lastSyncedAt: now } },
        { new: true }
      );

  // ── Phase 3: Mark raw doc as fully synced ────────────────────────────────
  await EbRawEvent.updateOne(
    { organizationId, externalId },
    { $set: { syncedAt: new Date() } }
  );

  console.log(
    `[Sync] Event ${isNew ? "inserted" : "updated"}: ${externalId} → master ${master._id}`
  );

  return { doc, isNew };
}

// ─────────────────────────────────────────────────────────────────────────────
// upsertOrders
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Two-phase bulk upsert for Eventbrite orders.
 *
 *   Phase 1 — Write all verbatim order payloads to eb_raw_orders in a single
 *             bulkWrite (syncedAt: null on each).
 *   Phase 2 — Normalize and bulk-upsert into MasterOrders, update FanProfile
 *             metrics, and process any inline attendees.
 *   Phase 3 — Stamp syncedAt on every successfully processed raw order doc.
 *
 * If Phase 2 throws, all raw docs for this batch are left with syncedAt: null
 * and are eligible for recovery replay keyed on externalEventId.
 *
 * @param {object[]} ebOrders
 * @param {ObjectId} organizationId
 * @param {ObjectId} masterEventId
 */
export async function upsertOrders(ebOrders, organizationId, masterEventId) {
  if (!Array.isArray(ebOrders) || ebOrders.length === 0) {
    return { upserted: 0, modified: 0, attendeesUpserted: 0, errors: [] };
  }

  const errors = [];
  const now = new Date();

  // ── Phase 1: Raw bulk write ──────────────────────────────────────────────
  const rawOps = [];

  for (const eb of ebOrders) {
    if (!eb?.id) continue;

    rawOps.push({
      updateOne: {
        filter: {
          organizationId,
          externalId: String(eb.id),
        },
        update: {
          $set: {
            payload:         eb,
            externalEventId: String(eb.event_id ?? ""),
            fetchedAt:       now,
            syncedAt:        null,
          },
        },
        upsert: true,
      },
    });
  }

  if (rawOps.length) {
    await EbRawOrder.bulkWrite(rawOps, { ordered: false });
  }

  // ── Phase 2a: Build MasterOrder ops ─────────────────────────────────────
  const orderOps    = [];
  const validOrders = [];

  for (const eb of ebOrders) {
    if (!eb?.id) {
      errors.push({ rawOrderId: null, message: "Order missing id field" });
      continue;
    }
    try {
      const externalOrderId = String(eb.id);
      const fields          = mapOrderFields(eb);

      orderOps.push({
        updateOne: {
          filter: { organizationId, platform: "eventbrite", externalOrderId },
          update: {
            $set: {
              ...fields,
              organizationId,
              platform: "eventbrite",
              externalOrderId,
              eventId:       masterEventId,
              lastSyncedAt:  now,
            },
          },
          upsert: true,
        },
      });

      validOrders.push(eb);
    } catch (err) {
      errors.push({ rawOrderId: eb.id, message: err.message });
    }
  }

  let upserted = 0;
  let modified = 0;

  if (orderOps.length) {
    const result = await Order.bulkWrite(orderOps, { ordered: false });
    upserted = result.upsertedCount;
    modified = result.modifiedCount;
  }

  // ── Phase 2b: FanProfile metric updates (atomic $inc / $max) ────────────
  const fanIncOps = [];

  for (const eb of validOrders) {
    const email = eb.email?.toLowerCase().trim();
    if (!email) continue;

    const grossValue  = eb.costs?.gross?.value ?? 0;
    const isRefunded  = eb.refunded ?? false;
    const displayName = [eb.first_name, eb.last_name].filter(Boolean).join(" ") || null;

    fanIncOps.push({
      updateOne: {
        filter: { organizationId, email },
        update: {
          $set: { lastSyncedAt: now },
          $inc: {
            "metrics.totalOrders": isRefunded ? 0 : 1,
            "metrics.totalSpent":  isRefunded ? 0 : grossValue,
          },
          $setOnInsert: {
            organizationId,
            source: "eventbrite",
            status: "booked",
            ...(displayName && { displayName }),
            "metrics.totalEventsAttended": 0,
            "metrics.engagementScore":     0,
            "metrics.churnRisk":           0,
            "consent.emailOptIn":          true,
          },
        },
        upsert: true,
      },
    });
  }

  if (fanIncOps.length) {
    await FanProfile.bulkWrite(fanIncOps, { ordered: false });
  }

  const fanMaxOps = validOrders
    .filter((eb) => eb.email && eb.created && !(eb.refunded ?? false))
    .map((eb) => ({
      updateOne: {
        filter: { organizationId, email: eb.email.toLowerCase().trim() },
        update: { $max: { "metrics.lastPurchaseAt": new Date(eb.created) } },
      },
    }));

  if (fanMaxOps.length) {
    await FanProfile.bulkWrite(fanMaxOps, { ordered: false });
  }

  // ── Phase 2c: Inline attendees (only present with ?expand=attendees) ─────
  const inlineAttendees = ebOrders.flatMap((eb) => eb.attendees ?? []);
  let attendeesUpserted = 0;

  if (inlineAttendees.length > 0) {
    const result = await upsertAttendees(
      inlineAttendees,
      organizationId,
      masterEventId,
      "inline"
    );
    attendeesUpserted = result.upsertedProfiles;
    errors.push(...result.errors);
  }

  // ── Phase 3: Stamp syncedAt on all successfully processed raw order docs ─
  const processedOrderIds = validOrders.map((eb) => String(eb.id));

  if (processedOrderIds.length) {
    await EbRawOrder.updateMany(
      { organizationId, externalId: { $in: processedOrderIds } },
      { $set: { syncedAt: new Date() } }
    );
  }

  console.log(
    `[Sync] Orders: ${upserted} inserted, ${modified} updated | ` +
    `Fan profiles touched: ${fanIncOps.length} | ` +
    `Inline attendees: ${attendeesUpserted} | Errors: ${errors.length}`
  );

  return { upserted, modified, attendeesUpserted, errors };
}

// ─────────────────────────────────────────────────────────────────────────────
// upsertAttendees
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Two-phase bulk upsert for Eventbrite attendees.
 *
 *   Phase 1 — Write all verbatim attendee payloads to eb_raw_attendees.
 *   Phase 2 — Normalize into FanProfile + PlatformTicket.
 *   Phase 3 — Stamp syncedAt on all successfully processed raw attendee docs.
 *
 * Write sequence within Phase 2 (order matters):
 *
 *   Step 1 — FanProfile upsert (email-keyed attendees only)
 *   Step 2 — Batch-resolve contact_id (one query, not N queries)
 *   Step 3 — PlatformTicket upsert (ALL attendees, with or without email)
 *
 * Attendees without an email address get a PlatformTicket row but NO
 * FanProfile — there is no merge key to create or match a CRM record.
 *
 * @param {object[]} ebAttendees
 * @param {ObjectId} organizationId
 * @param {ObjectId} masterEventId
 * @param {"inline"|"webhook"|"api"} [source="api"]
 */
export async function upsertAttendees(
  ebAttendees,
  organizationId,
  masterEventId,
  source = "api"
) {
  if (!Array.isArray(ebAttendees) || ebAttendees.length === 0) {
    return { upsertedProfiles: 0, upsertedTickets: 0, errors: [] };
  }

  const errors = [];
  const now    = new Date();

  // ── Phase 1: Raw bulk write ──────────────────────────────────────────────
  const rawAttendeeOps = [];

  for (const eb of ebAttendees) {
    if (!eb?.id) continue;

    rawAttendeeOps.push({
      updateOne: {
        filter: { organizationId, externalId: String(eb.id) },
        update: {
          $set: {
            payload:         eb,
            externalEventId: String(eb.event_id ?? ""),
            externalOrderId: eb.order_id ? String(eb.order_id) : null,
            source,
            fetchedAt:       now,
            syncedAt:        null,
          },
        },
        upsert: true,
      },
    });
  }

  if (rawAttendeeOps.length) {
    await EbRawAttendee.bulkWrite(rawAttendeeOps, { ordered: false });
  }

  // ── Phase 2: Normalize into FanProfile + PlatformTicket ─────────────────
  const withEmail    = [];
  const withoutEmail = [];

  for (const eb of ebAttendees) {
    if (!eb?.id) {
      errors.push({ rawAttendeeId: null, message: "Attendee missing id field" });
      continue;
    }
    const email = eb.profile?.email?.toLowerCase().trim();
    if (email) {
      withEmail.push({ eb, email });
    } else {
      withoutEmail.push(eb);
      console.warn(
        `[Sync] Attendee ${eb.id} has no email — PlatformTicket only, no FanProfile.`
      );
    }
  }

  // ── Step 1: FanProfile upserts ───────────────────────────────────────────
  const fanOps = withEmail.map(({ eb, email }) => {
    const checkedIn   = eb.checked_in ?? false;
    const displayName =
      eb.profile?.name ??
      ([eb.profile?.first_name, eb.profile?.last_name].filter(Boolean).join(" ") || null);
    const initialStatus = ebStatusToFanStatus(eb);
    const attendedInc   = checkedIn ? 1 : 0;
    const scanTimeStr   = eb.barcodes?.find((b) => b.status === "used")?.changed;
    const scanTime      = scanTimeStr ? new Date(scanTimeStr) : new Date();
    const phone         = eb.profile?.cell_phone || eb.profile?.phone || null;

    return {
      updateOne: {
        filter: { organizationId, email },
        update: {
          $set: {
            lastSyncedAt: now,
            ...(displayName && { displayName }),
            ...(phone && { phone }),
          },
          $addToSet: {
            emails: email,
            ...(phone && { phones: phone }),
          },
          ...(checkedIn && {
            $inc: { "metrics.totalEventsAttended": attendedInc },
            $max: { "metrics.lastEventAttendedAt": scanTime },
          }),
          $setOnInsert: {
            organizationId,
            email,
            source: "eventbrite",
            status: initialStatus,
            "metrics.totalOrders":         0,
            "metrics.totalSpent":          0,
            "metrics.engagementScore":     0,
            "metrics.churnRisk":           0,
            "consent.emailOptIn":          true,
          },
        },
        upsert: true,
      },
    };
  });

  let upsertedProfiles = 0;

  if (fanOps.length) {
    const result = await FanProfile.bulkWrite(fanOps, { ordered: false });
    upsertedProfiles = result.upsertedCount;
  }

  // ── Step 2: Batch-resolve contact_id for PlatformTicket FK ──────────────
  const emails = withEmail.map(({ email }) => email);

  const fanDocs = emails.length
    ? await FanProfile.find(
        { organizationId, email: { $in: emails } },
        { _id: 1, email: 1 }
      ).lean()
    : [];

  const emailToFanId = new Map(fanDocs.map((fp) => [fp.email, fp._id]));

  // ── Step 3: PlatformTicket upserts ───────────────────────────────────────
  const attendanceOps = [
    ...withEmail.map(({ eb, email }) =>
      buildAttendanceOp(eb, organizationId, masterEventId, emailToFanId.get(email) ?? null)
    ),
    ...withoutEmail.map((eb) =>
      buildAttendanceOp(eb, organizationId, masterEventId, null)
    ),
  ];

  let upsertedTickets = 0;

  if (attendanceOps.length) {
    const result = await PlatformTicket.bulkWrite(attendanceOps, { ordered: false });
    upsertedTickets = result.upsertedCount;
  }

  // ── Phase 3: Stamp syncedAt ──────────────────────────────────────────────
  const processedAttendeeIds = [
    ...withEmail.map(({ eb }) => String(eb.id)),
    ...withoutEmail.map((eb) => String(eb.id)),
  ];

  if (processedAttendeeIds.length) {
    await EbRawAttendee.updateMany(
      { organizationId, externalId: { $in: processedAttendeeIds } },
      { $set: { syncedAt: new Date() } }
    );
  }

  console.log(
    `[Sync] FanProfiles: ${upsertedProfiles} new | ` +
    `PlatformTickets: ${upsertedTickets} new | ` +
    `No-email skips: ${withoutEmail.length} | Errors: ${errors.length}`
  );

  return { upsertedProfiles, upsertedTickets, errors };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function buildAttendanceOp(eb, organizationId, masterEventId, fanProfileId) {
  const externalAttendeeId = String(eb.id);

  let ticketStatus = "active";
  if (eb.refunded)  ticketStatus = "refunded";
  else if (eb.cancelled) ticketStatus = "cancelled";

  const scanTimeStr = eb.barcodes?.find((b) => b.status === "used")?.changed;

  return {
    updateOne: {
      filter: { organizationId, eventId: masterEventId, externalAttendeeId },
      update: {
        $set: {
          organizationId,
          eventId:            masterEventId,
          platform:           "eventbrite",
          externalAttendeeId,
          contact_id:         fanProfileId ?? null,
          externalOrderId:    eb.order_id ? String(eb.order_id) : null,
          ticketClass:        eb.ticket_class_name ?? null,
          status:             ticketStatus,
          scanStatus:         eb.checked_in ?? false,
          scannedAt:          eb.checked_in && scanTimeStr ? new Date(scanTimeStr) : null,
          barcode:            eb.barcodes?.[0]?.barcode ?? null,
        },
      },
      upsert: true,
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// logFailure
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Persist a structured failure record for observability and retry tooling.
 * Called by workers on exhausted retries or per-record mapping errors.
 */
export async function logFailure({
  pipeline,
  jobId,
  error,
  jobPayload,
  context,
  attemptsMade,
}) {
  try {
    await FailureLog.create({
      pipeline,
      jobId:       String(jobId),
      failureType: error.failureType ?? "UNKNOWN",
      message:     error.message,
      stack:       error.stack,
      jobPayload,
      context,
      attemptsMade,
    });
  } catch (logErr) {
    console.error("[logFailure] Could not write FailureLog:", logErr.message);
  }
}