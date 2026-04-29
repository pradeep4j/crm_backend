/**
 * sync.service.js
 *
 * Upsert helpers for the Eventbrite webhook worker and bulk-sync pipeline.
 *
 * Architecture
 * ────────────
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
 */

import mongoose from "mongoose";
import { Events } from "../../models/masterEvents.model.js";
import { Order } from "../../models/masterOrder.model.js";
import { FanProfile } from "../../models/fanProfile.js";
import { PlatformTicket } from "../../models/platfomTickets.model.js";
import { FailureLog } from "../../models/failureLog.model.js";

// ─────────────────────────────────────────────────────────────────────────────
// Field mappers
// ─────────────────────────────────────────────────────────────────────────────

function mapEventFields(eb) {
  return {
    name: eb.name?.text ?? eb.name ?? null,
    description: eb.description?.text ?? null,
    status: eb.status ?? null,
    startDate: eb.start?.utc ? new Date(eb.start.utc) : null,
    endDate: eb.end?.utc ? new Date(eb.end.utc) : null,
    url: eb.url ?? null,
    capacity: eb.capacity ?? null,
    isFree: eb.is_free ?? false,
    currency: eb.currency ?? null,
    venueName: eb.venue?.name ?? null,
    venueAddress: eb.venue?.address?.localized_address_display ?? null,
    ticketClasses: (eb.ticket_classes ?? []).map((tc) => ({
      externalTicketClassId: String(tc.id),
      name: tc.name,
      free: tc.free,
      cost: tc.cost?.value ?? null,
      currency: tc.cost?.currency ?? null,
      quantityTotal: tc.quantity_total ?? null,
      quantitySold: tc.quantity_sold ?? null,
    })),
    rawData: eb,
  };
}

function mapOrderFields(eb) {
  // 1. Combine Eventbrite's separate name fields into a single string
  const fullName = [eb.first_name, eb.last_name].filter(Boolean).join(" ") || null;

  // 2. Map Eventbrite's status to your schema's strict enum 
  // Schema enum: ["pending", "completed", "refunded", "disputed"]
  let mappedStatus = "pending";
  if (eb.status === "placed") mappedStatus = "completed";
  if (eb.refunded) mappedStatus = "refunded";

  // 3. Return the exact nested structure your Order schema expects
  return {
    customer: {
      name: fullName,
      email: eb.email?.toLowerCase().trim() ?? null,
      phone: null, // Eventbrite usually hides phone in attendees, but schema expects it here
    },
    
    financials: {
      currency: eb.costs?.gross?.currency ?? "USD",
      grossValue: eb.costs?.gross?.value ?? 0,
      platformFee: eb.costs?.eventbrite_fee?.value ?? 0,
      tax: eb.costs?.tax?.value ?? 0,
      netValue: eb.costs?.base_price?.value ?? 0,
    },
    
    status: mappedStatus,

    // Optional: If you want to keep the raw Eventbrite data for debugging, 
    // you need to add `rawData: { type: Schema.Types.Mixed }` to your Mongoose schema!
    // rawData: eb, 
  };
}

/**
 * Derive an initial FanProfile status from an Eventbrite attendee.
 * Only used in $setOnInsert — never overwrites an existing CRM status.
 */
function ebStatusToFanStatus(eb) {
  if (eb.refunded)  return "refund_requested";
  if (eb.cancelled) return "not_interested";
  if (eb.checked_in) return "attended";
  return "booked"; // default for any confirmed ticket
}

// ─────────────────────────────────────────────────────────────────────────────
// upsertEvent
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Upsert a single Eventbrite event into the Events collection.
 * Returns { doc, isNew } so callers can log inserts vs updates.
 *
 * @param {object}   ebEvent
 * @param {ObjectId} organizationId
 */
export async function upsertEvent(ebEvent, organizationId) {
  if (!ebEvent?.id) throw new Error("upsertEvent: ebEvent.id is required");

  const externalEventId = String(ebEvent.id);
  const fields = mapEventFields(ebEvent);

  // $setOnInsert sentinel — detects insert vs update without a second query.
  const SENTINEL = "__insertedAt";

  const doc = await Events.findOneAndUpdate(
    { organizationId, platform: "eventbrite", externalEventId },
    {
      $set: {
        ...fields,
        organizationId,
        platform: "eventbrite",
        externalEventId,
        lastSyncedAt: new Date(),
      },
      $setOnInsert: { [SENTINEL]: new Date() },
    },
    { upsert: true, new: true }
  );

  const isNew = doc.get(SENTINEL) != null;
  if (isNew) {
    await Events.updateOne({ _id: doc._id }, { $unset: { [SENTINEL]: "" } });
  }

  console.log(
    `[Sync] Event ${isNew ? "inserted" : "updated"}: ${externalEventId} → ${doc._id}`
  );
  return { doc, isNew };
}

// ─────────────────────────────────────────────────────────────────────────────
// upsertOrders
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Bulk-upsert Eventbrite orders into MasterOrder AND update FanProfile metrics.
 *
 * For each order:
 *   1. Writes/updates the MasterOrder document.
 *   2. Upserts the FanProfile by email:
 *      - New profiles get source, status, consent defaults via $setOnInsert.
 *      - Existing profiles only get $inc on metrics — CRM fields untouched.
 *      - $max advances lastPurchaseAt without a read-modify-write.
 *
 * Inline attendees: if the order was fetched with ?expand=attendees, those
 * are forwarded to upsertAttendees — no extra API call needed.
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
  const orderOps = [];
  const validOrders = []; // used for FanProfile metric pass below

  // ── 1. Build MasterOrder ops ──────────────────────────────────────────────
  for (const eb of ebOrders) {
    if (!eb?.id) {
      errors.push({ rawOrderId: null, message: "Order missing id field" });
      continue;
    }
    try {
      const externalOrderId = String(eb.id);
      const fields = mapOrderFields(eb);

      orderOps.push({
        updateOne: {
          filter: { organizationId, platform: "eventbrite", externalOrderId },
          update: {
            $set: {
              ...fields,
              organizationId,
              platform: "eventbrite",
              externalOrderId,
              eventId: masterEventId,
              lastSyncedAt: new Date(),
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

  // ── 2. FanProfile metric updates (atomic $inc / $max) ────────────────────
  // Pass A: upsert the profile + $inc totals in one op.
  // We cannot combine $inc and $max in a single $setOnInsert op cleanly, so
  // we run two small bulkWrite passes — both are index-hit point writes.
  const fanIncOps = [];

  for (const eb of validOrders) {
    const email = eb.email?.toLowerCase().trim();
    if (!email) continue;

    const grossValue = eb.costs?.gross?.value ?? 0;
    const isRefunded = eb.refunded ?? false;
    const displayName =
      [eb.first_name, eb.last_name].filter(Boolean).join(" ") || null;

    fanIncOps.push({
      updateOne: {
        filter: { organizationId, email },
        update: {
          $set: { lastSyncedAt: new Date() },
          $inc: {
            "metrics.totalOrders": isRefunded ? 0 : 1,
            "metrics.totalSpent": isRefunded ? 0 : grossValue,
          },
          $setOnInsert: {
            organizationId,
            source: "eventbrite",
            status: "booked",
            ...(displayName && { displayName }),
            "metrics.totalEventsAttended": 0, 
            "metrics.engagementScore": 0,
            "metrics.churnRisk": 0,
            "consent.emailOptIn": true,
          },
        },
        upsert: true,
      },
    });
  }

  if (fanIncOps.length) {
    await FanProfile.bulkWrite(fanIncOps, { ordered: false });
  }

  // Pass B: advance lastPurchaseAt only for non-refunded orders.
  // $max sets the field only if the incoming value is greater — no race risk.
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

  // ── 3. Inline attendees (only present when fetched with ?expand=attendees) ─
  const inlineAttendees = ebOrders.flatMap((eb) => eb.attendees ?? []);
  let attendeesUpserted = 0;

  if (inlineAttendees.length > 0) {
    const result = await upsertAttendees(inlineAttendees, organizationId, masterEventId);
    attendeesUpserted = result.upsertedProfiles;
    errors.push(...result.errors);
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
 * Bulk-upsert Eventbrite attendees into FanProfile + PlatformTicket.
 *
 * Write sequence (order matters):
 *
 *   Step 1 — FanProfile upsert (email-keyed attendees only)
 *     $set   : identity snapshot (email, displayName) — keeps them current.
 *     $inc   : metrics.totalEventsAttended when checked_in (atomic).
 *     $max   : metrics.lastEventAttendedAt — only ever advances forward.
 *     $setOnInsert: source, status, consent defaults — insert-only, never
 *              overwrites data set manually or by another integration.
 *
 *   Step 2 — Resolve contact_id (one batch query, not N queries)
 *     After the upserts we fetch _id for every email so we can FK
 *     PlatformTicket back to FanProfile.
 *
 *   Step 3 — PlatformTicket upsert (ALL attendees, with or without email)
 *     Keyed on (organizationId + eventId + externalAttendeeId).
 *     Holds all ticket-level / platform-specific fields.
 *     contact_id is null for attendees with no email.
 *
 * Attendees without an email address get a PlatformTicket row but NO
 * FanProfile — there is no merge key to create or match a CRM record.
 *
 * @param {object[]} ebAttendees
 * @param {ObjectId} organizationId
 * @param {ObjectId} masterEventId
 */
export async function upsertAttendees(ebAttendees, organizationId, masterEventId) {
  if (!Array.isArray(ebAttendees) || ebAttendees.length === 0) {
    return { upsertedProfiles: 0, upsertedTickets: 0, errors: [] };
  }

  const errors = [];
  const withEmail = [];    // { eb, email }
  const withoutEmail = []; // eb only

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

  // ── Step 1: FanProfile upserts ────────────────────────────────────────────
  const fanOps = withEmail.map(({ eb, email }) => {
    const checkedIn = eb.checked_in ?? false;
    const displayName =
      eb.profile?.name ??
      ([eb.profile?.first_name, eb.profile?.last_name].filter(Boolean).join(" ") || null);
    const initialStatus = ebStatusToFanStatus(eb);

    const attendedInc = eb.checked_in ? 1 : 0;
    const scanTimeStr = eb.barcodes?.find(b => b.status === "used")?.changed;
    const scanTime = scanTimeStr ? new Date(scanTimeStr) : new Date();
    const phone = eb.profile?.cell_phone || eb.profile?.phone || null;

    return {
      updateOne: {
        filter: { organizationId, email },
        update: {
          $set: {
            // Always refresh identity snapshot — a later sync may have richer data
            lastSyncedAt: new Date(),
            ...(displayName && { displayName }),
            ...(phone && { phone }),
          },
          $addToSet: {
            emails: email,
            ...(phone && { phones: phone }) 
          },
          ...(checkedIn && {
            $inc: { "metrics.totalEventsAttended": attendedInc },
            $max: { "metrics.lastEventAttendedAt": scanTime },
          }),
          $setOnInsert: {
            // Insert-only — human CRM edits and other-source data are preserved
            organizationId,
            email,
            source: "eventbrite",
            status: initialStatus,
            "metrics.totalOrders": 0,
            "metrics.totalSpent": 0,
            "metrics.engagementScore": 0,
            "metrics.churnRisk": 0,
            "consent.emailOptIn": true,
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

  // ── Step 2: Batch-resolve contact_id for PlatformTicket FK ────────────
  // Single query across all emails — not one query per attendee.
  const emails = withEmail.map(({ email }) => email);

  const fanDocs = emails.length
    ? await FanProfile.find(
        { organizationId, email: { $in: emails } },
        { _id: 1, email: 1 }
      ).lean()
    : [];

  const emailToFanId = new Map(fanDocs.map((fp) => [fp.email, fp._id]));

  // ── Step 3: PlatformTicket upserts ──────────────────────────────────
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

/**
 * Build a single PlatformTicket bulkWrite op.
 * Maps Eventbrite attendee payload to PlatformTicket schema.
 * Shared between the with-email and without-email attendee paths.
 */
function buildAttendanceOp(eb, organizationId, masterEventId, fanProfileId) {
  const externalAttendeeId = String(eb.id);
  
  // Derive ticket status from Eventbrite fields
  let ticketStatus = "active";
  if (eb.refunded) {
    ticketStatus = "refunded";
  } else if (eb.cancelled) {
    ticketStatus = "cancelled";
  }

  // 🔥 Extract the real scan time from the barcode
  const scanTimeStr = eb.barcodes?.find(b => b.status === "used")?.changed;

  return {
    updateOne: {
      filter: { organizationId, eventId: masterEventId, externalAttendeeId },
      update: {
        $set: {
          organizationId,
          eventId: masterEventId,
          platform: "eventbrite",
          externalAttendeeId,
          contact_id: fanProfileId ?? null,

          // Ticket-level fields
          externalOrderId: eb.order_id ? String(eb.order_id) : null,
          ticketClass: eb.ticket_class_name ?? null,
          status: ticketStatus,
          scanStatus: eb.checked_in ?? false,
          
          // 🔥 Use the extracted scan time here
          scannedAt: eb.checked_in && scanTimeStr ? new Date(scanTimeStr) : null,
          
          barcode: eb.barcodes?.[0]?.barcode ?? null,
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
 *
 * @param {object} opts
 * @param {string}   opts.pipeline       Queue name constant
 * @param {string}   opts.jobId          BullMQ job id
 * @param {Error}    opts.error          The thrown error
 * @param {object}   opts.jobPayload     Original job.data
 * @param {object}   opts.context        Extra ids (organizationId, externalEventId …)
 * @param {number}   opts.attemptsMade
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
      jobId: String(jobId),
      failureType: error.failureType ?? "UNKNOWN",
      message: error.message,
      stack: error.stack,
      jobPayload,
      context,
      attemptsMade,
    });
  } catch (logErr) {
    // Never let a logging failure crash the worker
    console.error("[logFailure] Could not write FailureLog:", logErr.message);
  }
}