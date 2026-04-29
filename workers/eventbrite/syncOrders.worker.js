/**
 * workers/syncOrders.worker.js
 *
 * Worker 2 of 2 in the Eventbrite sync pipeline.
 *
 * Responsibilities:
 *  1. Consume a job from the `eventbrite:sync-orders` queue
 *  2. Call Eventbrite API → get all orders for ONE event
 *  3. Bulk-upsert orders into MasterOrders
 *  4. On exhausted retries → write a FailureLog document
 *
 * Entry point: start as a separate Node.js process.
 *   node workers/syncOrders.worker.js
 */

import { Worker } from "bullmq";
import "dotenv/config";
import mongoose from "mongoose";
import {
  bullMQConnection,   // ← the extracted ioredis config, not a live client
  QUEUE_NAMES,
} from "../../queues/eventbriteSync.queue.js";
import { fetchOrdersByEvent } from "../../services/eventbrite/eventbrite.service.js";
import { upsertOrders, logFailure } from "../../modules/eventbrite/services/sync.service.js";
// import { upsertOrders, logFailure } from "../../services/eventbrite/sync.service.js";
import { connectDB } from "../../config/db.js";

// ---------------------------------------------------------------------------
// Job processor
// ---------------------------------------------------------------------------

/**
 * @param {import('bullmq').Job} job
 */
async function processSyncOrdersJob(job) {
  const { organizationId, externalEventId, masterEventId } = job.data;

  console.log(
    `[syncOrders.worker] Starting job ${job.id} | ebEvent=${externalEventId} | masterEvent=${masterEventId}`
  );

  // ── Step 1: Fetch all orders from Eventbrite for this event ───────────────
  await job.updateProgress(10);
  const rawOrders = await fetchOrdersByEvent(externalEventId);

  console.log(
    `[syncOrders.worker] Fetched ${rawOrders.length} orders for event ${externalEventId}`
  );

  if (!rawOrders.length) {
    await job.updateProgress(100);
    return { totalFetched: 0, upserted: 0, modified: 0, errors: [] };
  }

  // ── Step 2: Bulk upsert into MasterOrders ─────────────────────────────────
  await job.updateProgress(50);

  const orgObjectId = new mongoose.Types.ObjectId(organizationId);
  const eventObjectId = new mongoose.Types.ObjectId(masterEventId);

  console.log(orgObjectId, eventObjectId);

  const { upserted, modified, errors } = await upsertOrders(
    rawOrders,
    orgObjectId,
    eventObjectId
  );

  // ── Step 3: Log any per-order mapping failures that happened inside upsertOrders
  if (errors.length) {
    console.warn(
      `[syncOrders.worker] ${errors.length} order mapping error(s) for event ${externalEventId}`
    );

    for (const e of errors) {
      const mappingErr = new Error(e.message);
      mappingErr.failureType = "MAPPING_ERROR";

      await logFailure({
        pipeline: QUEUE_NAMES.SYNC_ORDERS,
        jobId: job.id,
        error: mappingErr,
        jobPayload: { ...job.data, failedOrderId: e.rawOrderId },
        context: {
          organizationId: orgObjectId,
          platform: "eventbrite",
          externalEventId: String(externalEventId),
          externalOrderId: String(e.rawOrderId),
        },
        attemptsMade: job.attemptsMade,
      });
    }
  }

  await job.updateProgress(100);

  return {
    totalFetched: rawOrders.length,
    upserted,
    modified,
    mappingErrors: errors.length,
  };
}

// ---------------------------------------------------------------------------
// Worker instantiation
// ---------------------------------------------------------------------------

async function startWorker() {
  await connectDB();

  const worker = new Worker(QUEUE_NAMES.SYNC_ORDERS, processSyncOrdersJob, {
    connection: bullMQConnection,
    // Higher concurrency here: order jobs are independent and I/O-bound
    concurrency: 10,
  });

  // ── Lifecycle hooks ─────────────────────────────────────────────────────
  worker.on("completed", (job, result) => {
    console.log(
      `[syncOrders.worker] ✅ Job ${job.id} completed | event=${job.data.externalEventId} | upserted=${result.upserted} | modified=${result.modified}`
    );
  });

  worker.on("failed", async (job, err) => {
    const isExhausted = job.attemptsMade >= (job.opts.attempts ?? 3);

    console.error(
      `[syncOrders.worker] ❌ Job ${job.id} failed (attempt ${job.attemptsMade}) | event=${job.data.externalEventId} | ${err.message}`
    );

    if (isExhausted) {
      err.failureType = err.failureType ?? "UNKNOWN";
      await logFailure({
        pipeline: QUEUE_NAMES.SYNC_ORDERS,
        jobId: job.id,
        error: err,
        jobPayload: job.data,
        context: {
          organizationId: job.data.organizationId
            ? new mongoose.Types.ObjectId(job.data.organizationId)
            : undefined,
          platform: "eventbrite",
          externalEventId: String(job.data.externalEventId),
        },
        attemptsMade: job.attemptsMade,
      });
    }
  });

  worker.on("error", (err) => {
    console.error("[syncOrders.worker] Worker error:", err.message);
  });

  console.log("[syncOrders.worker] 🚀 Listening on queue:", QUEUE_NAMES.SYNC_ORDERS);
}

startWorker().catch((err) => {
  console.error("[syncOrders.worker] Fatal startup error:", err);
  process.exit(1);
});