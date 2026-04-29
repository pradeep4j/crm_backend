/**
 * scripts/replayUnsynced.js
 *
 * Recovery utility — replays any raw Eventbrite documents whose master write
 * never completed (syncedAt: null) without making a single Eventbrite API call.
 *
 * Usage:
 *   node scripts/replayUnsynced.js
 *   node scripts/replayUnsynced.js --type=events
 *   node scripts/replayUnsynced.js --type=orders --orgId=<organizationId>
 *   node scripts/replayUnsynced.js --type=attendees --orgId=<organizationId>
 *
 * Options:
 *   --type    Which collection to replay: events | orders | attendees | all (default: all)
 *   --orgId   Limit replay to a single organization (optional)
 *   --dry-run Print what would be replayed without writing anything
 *
 * Exit codes:
 *   0  All documents replayed successfully (or nothing to replay)
 *   1  One or more documents failed to replay (details logged to console)
 */

import "dotenv/config";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import { EbRawEvent } from "../models/eventbrite/ebRawEvent.model.js";
import { EbRawOrder } from "../models/eventbrite/ebRawOrder.model.js";
import { EbRawAttendee } from "../models/eventbrite/ebRawAttendee.model.js";
import {
  upsertEvent,
  upsertOrders,
  upsertAttendees,
} from "../services/eventbrite/sync.service.js";

// ── CLI argument parsing ─────────────────────────────────────────────────────

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, v] = a.slice(2).split("=");
      return [k, v ?? true];
    })
);

const TYPE = args.type ?? "all";
const ORG_ID = args.orgId ?? null;
const DRY_RUN = args["dry-run"] === true || args["dry-run"] === "true";

if (!["all", "events", "orders", "attendees"].includes(TYPE)) {
  console.error(`Unknown --type="${TYPE}". Use: events | orders | attendees | all`);
  process.exit(1);
}

if (DRY_RUN) {
  console.log("[replayUnsynced] DRY RUN — no writes will be performed.\n");
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function buildFilter(extra = {}) {
  const filter = { syncedAt: null, ...extra };
  if (ORG_ID) filter.organizationId = new mongoose.Types.ObjectId(ORG_ID);
  return filter;
}

// ── Replay functions ─────────────────────────────────────────────────────────

async function replayEvents() {
  const docs = await EbRawEvent.find(buildFilter()).lean();
  console.log(`[replayUnsynced:events] Found ${docs.length} unsynced raw event(s).`);

  let ok = 0;
  let fail = 0;

  for (const raw of docs) {
    if (DRY_RUN) {
      console.log(`  → Would replay event ${raw.externalId} for org ${raw.organizationId}`);
      continue;
    }
    try {
      await upsertEvent(raw.payload, raw.organizationId);
      ok++;
    } catch (err) {
      fail++;
      console.error(
        `  ✗ Failed to replay event ${raw.externalId} | ${err.message}`
      );
    }
  }

  if (!DRY_RUN) {
    console.log(`[replayUnsynced:events] ✅ ${ok} replayed | ❌ ${fail} failed`);
  }
  return fail;
}

async function replayOrders() {
  // Group by (organizationId + externalEventId) so we can call upsertOrders
  // with the correct masterEventId resolved from MasterEvents.
  const docs = await EbRawOrder.find(buildFilter()).lean();
  console.log(`[replayUnsynced:orders] Found ${docs.length} unsynced raw order(s).`);

  if (!docs.length) return 0;

  // Group orders by org + eventId so we can resolve masterEventId per group
  const groups = new Map();
  for (const raw of docs) {
    const key = `${raw.organizationId}::${raw.externalEventId}`;
    if (!groups.has(key)) {
      groups.set(key, {
        organizationId: raw.organizationId,
        externalEventId: raw.externalEventId,
        orders: [],
      });
    }
    groups.get(key).orders.push(raw.payload);
  }

  const { Events } = await import("../models/masterEvents.model.js");

  let ok = 0;
  let fail = 0;

  for (const { organizationId, externalEventId, orders } of groups.values()) {
    if (DRY_RUN) {
      console.log(
        `  → Would replay ${orders.length} order(s) for event ${externalEventId} org ${organizationId}`
      );
      continue;
    }

    try {
      const masterEvent = await Events.findOne({
        organizationId,
        platform: "eventbrite",
        externalEventId,
      }).lean();

      if (!masterEvent) {
        console.warn(
          `  ⚠ No MasterEvent found for externalEventId=${externalEventId} — skipping ${orders.length} order(s). Run event replay first.`
        );
        fail += orders.length;
        continue;
      }

      await upsertOrders(
        orders,
        new mongoose.Types.ObjectId(organizationId),
        masterEvent._id
      );
      ok += orders.length;
    } catch (err) {
      fail += orders.length;
      console.error(
        `  ✗ Failed to replay orders for event ${externalEventId} | ${err.message}`
      );
    }
  }

  if (!DRY_RUN) {
    console.log(`[replayUnsynced:orders] ✅ ${ok} replayed | ❌ ${fail} failed`);
  }
  return fail;
}

async function replayAttendees() {
  const docs = await EbRawAttendee.find(buildFilter()).lean();
  console.log(
    `[replayUnsynced:attendees] Found ${docs.length} unsynced raw attendee(s).`
  );

  if (!docs.length) return 0;

  // Group by org + eventId, same pattern as orders
  const groups = new Map();
  for (const raw of docs) {
    const key = `${raw.organizationId}::${raw.externalEventId}`;
    if (!groups.has(key)) {
      groups.set(key, {
        organizationId: raw.organizationId,
        externalEventId: raw.externalEventId,
        source: raw.source,
        attendees: [],
      });
    }
    groups.get(key).attendees.push(raw.payload);
  }

  const { Events } = await import("../models/masterEvents.model.js");

  let ok = 0;
  let fail = 0;

  for (const {
    organizationId,
    externalEventId,
    source,
    attendees,
  } of groups.values()) {
    if (DRY_RUN) {
      console.log(
        `  → Would replay ${attendees.length} attendee(s) for event ${externalEventId} org ${organizationId}`
      );
      continue;
    }

    try {
      const masterEvent = await Events.findOne({
        organizationId,
        platform: "eventbrite",
        externalEventId,
      }).lean();

      if (!masterEvent) {
        console.warn(
          `  ⚠ No MasterEvent found for externalEventId=${externalEventId} — skipping ${attendees.length} attendee(s). Run event replay first.`
        );
        fail += attendees.length;
        continue;
      }

      await upsertAttendees(
        attendees,
        new mongoose.Types.ObjectId(organizationId),
        masterEvent._id,
        source
      );
      ok += attendees.length;
    } catch (err) {
      fail += attendees.length;
      console.error(
        `  ✗ Failed to replay attendees for event ${externalEventId} | ${err.message}`
      );
    }
  }

  if (!DRY_RUN) {
    console.log(
      `[replayUnsynced:attendees] ✅ ${ok} replayed | ❌ ${fail} failed`
    );
  }
  return fail;
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  await connectDB();

  let totalFailures = 0;

  // Order matters: events must exist before orders; orders before attendees
  // (when attendees arrive inline via orders, they're already handled by
  // upsertOrders — the attendee replay is only needed for the webhook / api path)
  if (TYPE === "all" || TYPE === "events") {
    totalFailures += await replayEvents();
  }
  if (TYPE === "all" || TYPE === "orders") {
    totalFailures += await replayOrders();
  }
  if (TYPE === "all" || TYPE === "attendees") {
    totalFailures += await replayAttendees();
  }

  await mongoose.disconnect();

  if (totalFailures > 0) {
    console.error(
      `\n[replayUnsynced] Finished with ${totalFailures} failure(s). Check logs above.`
    );
    process.exit(1);
  } else {
    console.log("\n[replayUnsynced] All documents replayed successfully.");
    process.exit(0);
  }
}

main().catch((err) => {
  console.error("[replayUnsynced] Fatal error:", err);
  process.exit(1);
});