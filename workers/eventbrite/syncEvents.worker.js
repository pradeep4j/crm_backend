/**
 * workers/syncEvents.worker.js
 *
 * Worker 1 of 2 in the Eventbrite sync pipeline.
 *
 * Responsibilities:
 *  1. Consume a job from the `eventbrite:sync-events` queue
 *  2. Call Eventbrite API → get all events for the organizer
 *  3. Upsert each event into MasterEvents
 *  4. Fan out one `eventbrite:sync-orders` job per event
 *  5. On exhausted retries → write a FailureLog document
 *
 * Entry point: start this file as a separate Node.js process.
 * e.g. in your Procfile / docker-compose / pm2 ecosystem:
 *   node workers/syncEvents.worker.js
 */
import "dotenv/config";
import { Worker } from "bullmq";
import mongoose from "mongoose";
import {
  bullMQConnection,
  QUEUE_NAMES,
  syncOrdersQueue,
} from "../../queues/eventbriteSync.queue.js";
import { fetchEventsByOrganizer } from "../../services/eventbrite/eventbrite.service.js";
import { upsertEvent, logFailure } from "../../modules/eventbrite/services/sync.service.js";
import { connectDB } from "../../config/db.js";


// ---------------------------------------------------------------------------
// Job processor
// ---------------------------------------------------------------------------

/**
 * @param {import('bullmq').Job} job
 */
async function processSyncEventsJob(job) {
  const { organizationId, externalOrganizerId, eventbriteOrganizationId } = job.data;

  console.log(
    `[syncEvents.worker] Starting job ${job.id} | org=${organizationId} | ebOrg=${eventbriteOrganizationId} | ebOrganizer=${externalOrganizerId}`
  );

  // ── Step 1: Fetch all events from Eventbrite ──────────────────────────────
  await job.updateProgress(10);
  
  // This fetches ALL events for the entire Eventbrite Organization
  const rawEvents = await fetchEventsByOrganizer(eventbriteOrganizationId);

  // 🎯 NEW: Filter events to only include the specific Organizer they mapped
  const targetEvents = rawEvents.filter(
    (event) => String(event.organizer_id) === String(externalOrganizerId)
  );

  console.log(
    `[syncEvents.worker] Fetched ${rawEvents.length} total events, filtered to ${targetEvents.length} for mapped organizer.`
  );

  // ── Step 2: Upsert events into MasterEvents ───────────────────────────────
  await job.updateProgress(30);

  const orgObjectId = new mongoose.Types.ObjectId(organizationId);
  const upsertedEvents = [];
  const eventUpsertErrors = [];

  // 🎯 Make sure to loop over targetEvents, not rawEvents
  for (const rawEvent of targetEvents) {
    try {
      const { doc, isNew } = await upsertEvent(rawEvent, orgObjectId);
      upsertedEvents.push({ masterEventId: doc._id.toString(), externalEventId: rawEvent.id });

      if (isNew) {
        console.log(`[syncEvents.worker]  ↳ Inserted new event: ${rawEvent.id} → ${doc._id}`);
      } else {
        console.log(`[syncEvents.worker]  ↳ Updated event: ${rawEvent.id} → ${doc._id}`);
      }
    } catch (err) {
      // Don't abort the whole batch – log and continue
      err.failureType = err.failureType ?? "UPSERT_ERROR";
      eventUpsertErrors.push({ externalEventId: rawEvent.id, message: err.message });

      await logFailure({
        pipeline: QUEUE_NAMES.SYNC_EVENTS,
        jobId: job.id,
        error: err,
        jobPayload: job.data,
        context: {
          organizationId: orgObjectId,
          platform: "eventbrite",
          externalEventId: String(rawEvent.id),
        },
        attemptsMade: job.attemptsMade,
      });
    }
  }

  // ── Step 3: Fan out one sync-orders job per successfully upserted event ───
  await job.updateProgress(70);

  const orderJobs = upsertedEvents.map(({ masterEventId, externalEventId }) => ({
    name: `sync-orders:${externalEventId}`,
    data: {
      organizationId,
      externalEventId: String(externalEventId),
      masterEventId,
    },
  }));

  if (orderJobs.length) {
    await syncOrdersQueue.addBulk(orderJobs);
    console.log(
      `[syncEvents.worker] Dispatched ${orderJobs.length} sync-orders jobs`
    );
    // NOTE: Do NOT also fan out syncAttendees jobs here.
    // syncOrders fetches orders with expand=attendees and upsertOrders
    // writes inline attendees automatically. A separate attendees fan-out
    // would duplicate writes and race on the same records.
    // syncAttendees worker is only used by the webhook path (resourceType="attendees").
  }

  await job.updateProgress(100);

  // Return a summary stored in BullMQ's job result (visible in Bull Board)
  return {
    totalFetchedFromOrg: rawEvents.length,
    totalMatchingOrganizer: targetEvents.length, // Added to summary
    upserted: upsertedEvents.length,
    orderJobsDispatched: orderJobs.length,
    eventUpsertErrors,
  };
}

async function startWorker() {
  await connectDB();

  const worker = new Worker(QUEUE_NAMES.SYNC_EVENTS, processSyncEventsJob, {
    connection: bullMQConnection,
    concurrency: 2, // process up to 2 sync-events jobs simultaneously
  });

  // ── Lifecycle hooks ─────────────────────────────────────────────────────
  worker.on("completed", (job, result) => {
    console.log(
      `[syncEvents.worker] ✅ Job ${job.id} completed | upserted=${result.upserted} | orderJobs=${result.orderJobsDispatched}`
    );
  });

  worker.on("failed", async (job, err) => {
    const isExhausted = job.attemptsMade >= (job.opts.attempts ?? 3);

    console.error(
      `[syncEvents.worker] ❌ Job ${job.id} failed (attempt ${job.attemptsMade}) | ${err.message}`
    );

    // Only write the FailureLog after all retries are exhausted to avoid
    // duplicate failure documents for transient errors
    if (isExhausted) {
      err.failureType = err.failureType ?? "UNKNOWN";
      await logFailure({
        pipeline: QUEUE_NAMES.SYNC_EVENTS,
        jobId: job.id,
        error: err,
        jobPayload: job.data,
        context: {
          organizationId: job.data.organizationId
            ? new mongoose.Types.ObjectId(job.data.organizationId)
            : undefined,
          platform: "eventbrite",
        },
        attemptsMade: job.attemptsMade,
      });
    }
  });

  worker.on("error", (err) => {
    console.error("[syncEvents.worker] Worker error:", err.message);
  });

  console.log("[syncEvents.worker] 🚀 Listening on queue:", QUEUE_NAMES.SYNC_EVENTS);
}

startWorker().catch((err) => {
  console.error("[syncEvents.worker] Fatal startup error:", err);
  process.exit(1);
});