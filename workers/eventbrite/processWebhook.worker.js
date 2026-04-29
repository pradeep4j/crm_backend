import { Worker } from "bullmq";
import "dotenv/config";
import mongoose from "mongoose";
import { bullMQConnection, QUEUE_NAMES } from "../../queues/eventbriteSync.queue.js";
import { PlatformAccount } from "../../models/platformAccountModel.js";
import { decrypt } from "../../utils/crypto.js";
import { upsertEvent, upsertOrders, upsertAttendees } from "../../modules/eventbrite/services/sync.service.js";
import { connectDB } from "../../config/db.js";
import { Events } from "../../models/masterEvents.model.js";
import { EbWebhookAuditLog } from "../../modules/eventbrite/models/raw.model.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function fetchResource(apiUrl, token) {
  const response = await fetch(apiUrl, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(
      `Eventbrite API returned ${response.status}: ${JSON.stringify(errorData)}`
    );
  }

  return response.json();
}

/**
 * Resolve the MasterEvent for a given Eventbrite externalEventId.
 *
 * Queries MasterEvents directly by (organizationId, platform, externalEventId),
 * which hits the existing unique partial index on the collection.
 *
 * Returns null if no master exists yet — meaning the event has not been
 * through the sync pipeline yet and the order/attendee job should be skipped.
 */
async function resolveMasterEvent(orgObjectId, externalEventId) {
  if (!externalEventId) return null;

  return Events.findOne({
    organizationId: orgObjectId,
    platform: "eventbrite",
    externalEventId: String(externalEventId),
  }).lean();
}

/**
 * Write an immutable audit record.
 * Called for every "update" intent and all sub-resource notifications.
 * Nothing in the source-of-truth collections is touched.
 */
async function writeAuditLog({
  organizationId,
  action,
  resourceType,
  resourceId,
  parentType,
  parentId,
  data,
}) {
  await EbWebhookAuditLog.create({
    organizationId,
    action,
    resourceType,
    resourceId,
    parentType:  parentType ?? null,
    parentId:    parentId   ?? null,
    payload:     data,
    receivedAt:  new Date(),
  });
  console.log(
    `[Webhook Worker] Audit log written: ${action} (${resourceType}:${resourceId})`
  );
}

// ---------------------------------------------------------------------------
// Create handlers — write to source-of-truth collections
// ---------------------------------------------------------------------------

async function handleCreateEvent(data, orgObjectId) {
  console.log(`[Webhook Worker] Creating event ${data.id}`);
  await upsertEvent(data, orgObjectId);
}

async function handleCreateOrder(data, orgObjectId) {
  console.log(`[Webhook Worker] Creating order ${data.id}`);

  const masterEvent = await resolveMasterEvent(orgObjectId, data.event_id);

  if (!masterEvent) {
    console.warn(
      `[Webhook Worker] No master event found for Eventbrite event ${data.event_id} ` +
      `(order ${data.id}) — event may not have been synced yet. Skipping.`
    );
    return;
  }

  await upsertOrders([data], orgObjectId, masterEvent._id);
}

async function handleCreateAttendee(data, orgObjectId) {
  console.log(`[Webhook Worker] Creating attendee ${data.id}`);

  const masterEvent = await resolveMasterEvent(orgObjectId, data.event_id);

  if (!masterEvent) {
    console.warn(
      `[Webhook Worker] No master event found for Eventbrite event ${data.event_id} ` +
      `(attendee ${data.id}) — event may not have been synced yet. Skipping.`
    );
    return;
  }

  await upsertAttendees([data], orgObjectId, masterEvent._id, "webhook");
}

// ---------------------------------------------------------------------------
// Routing tables
// ---------------------------------------------------------------------------

/**
 * Top-level Eventbrite resources that map directly to source-of-truth collections.
 * Everything else (ticket_classes, barcodes, venue changes, organizer updates…)
 * is a sub-resource and goes to the audit log regardless of intent.
 */
const TOP_LEVEL_RESOURCES = new Set(["events", "orders", "attendees"]);

const CREATE_HANDLERS = {
  events:    handleCreateEvent,
  orders:    handleCreateOrder,
  attendees: handleCreateAttendee,
};

// ---------------------------------------------------------------------------
// Main job processor
// ---------------------------------------------------------------------------

async function processWebhookJob(job) {
  const {
    apiUrl,
    action,
    intent,       // "create" | "update"
    resourceType, // e.g. "ticket_classes", "events", "orders"
    resourceId,
    parentType,   // null for top-level resources
    parentId,
    organizationId,
    platformAccountId,
  } = job.data;

  const orgObjectId = new mongoose.Types.ObjectId(organizationId);

  // Resolve OAuth token
  const account = await PlatformAccount.findById(platformAccountId);
  if (!account?.accessToken) throw new Error("Missing active OAuth token.");
  const token = decrypt(account.accessToken);

  // Fetch the specific resource Eventbrite is notifying us about
  const data = await fetchResource(apiUrl, token);

  console.log("[Webhook Worker] Processing:", {
    action,
    intent,
    resourceType,
    resourceId,
    fetchedId: data.id,
  });

  const isTopLevel    = TOP_LEVEL_RESOURCES.has(resourceType);
  const isSubResource = !isTopLevel;

  // ------------------------------------------------------------------
  // RULE: sub-resources → audit log only, always.
  //
  // ticket_class.updated is the canonical example: the URL is
  //   /v3/events/123/ticket_classes/456/
  // resourceType="ticket_classes" is not in TOP_LEVEL_RESOURCES, so it
  // lands here — we record the change and never touch MasterEvent.
  // ------------------------------------------------------------------
  if (isSubResource) {
    console.log(
      `[Webhook Worker] Sub-resource ${resourceType}:${resourceId} ` +
      `(parent ${parentType}:${parentId}) → audit log only`
    );
    await writeAuditLog({
      organizationId: orgObjectId,
      action,
      resourceType,
      resourceId,
      parentType,
      parentId,
      data,
    });
    return { success: true, action, resourceType, routed: "audit" };
  }

  // ------------------------------------------------------------------
  // RULE: top-level update intent → audit log only.
  //
  // event.updated, order.updated, order.refunded, etc.
  // We record what changed but never overwrite source-of-truth.
  // ------------------------------------------------------------------
  if (intent === "update") {
    console.log(
      `[Webhook Worker] Update intent for ${resourceType}:${resourceId} → audit log only`
    );
    await writeAuditLog({
      organizationId: orgObjectId,
      action,
      resourceType,
      resourceId,
      parentType,
      parentId,
      data,
    });
    return { success: true, action, resourceType, routed: "audit" };
  }

  // ------------------------------------------------------------------
  // RULE: top-level create intent → source-of-truth collections.
  //
  // event.created / event.published, order.placed, etc.
  // ------------------------------------------------------------------
  const handler = CREATE_HANDLERS[resourceType];

  if (!handler) {
    console.log(
      `[Webhook Worker] No create handler for resourceType: ${resourceType} — skipping`
    );
    return { success: true, action, resourceType, routed: "skipped" };
  }

  await handler(data, orgObjectId);
  return { success: true, action, resourceType, routed: "source-of-truth" };
}

// ---------------------------------------------------------------------------
// Worker bootstrap
// ---------------------------------------------------------------------------

async function startWorker() {
  await connectDB();

  const worker = new Worker(
    QUEUE_NAMES.PROCESS_WEBHOOK,
    processWebhookJob,
    {
      connection: bullMQConnection,
      concurrency: 5,
    }
  );

  worker.on("failed", (job, err) => {
    console.error(`[Webhook Worker] Job ${job.id} failed: ${err.message}`);
  });

  console.log(`[Webhook Worker] Listening on ${QUEUE_NAMES.PROCESS_WEBHOOK}`);
}

startWorker();