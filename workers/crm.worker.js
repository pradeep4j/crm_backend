import { Worker } from "bullmq";
import "dotenv/config";
import mongoose from "mongoose";
import { getRedisClient } from "../config/redis.js";
import { validateCRMEvent } from "../utils/helpers/crmEventValidator.helper.js";
import { handleCRMEvent } from "../events/crmEventHandler.js";
import { EventLog } from "../models/eventLogModel.js";
import { connectDB } from "../config/db.js";

await connectDB();

const crmWorker = new Worker(
  "crmQueue",
  async (job) => {
    const event = job.data;

    // 1. Validate event shape before touching the DB
    validateCRMEvent(event);

    // 2. Idempotency check — outside the transaction intentionally.
    //    If the event was already processed we exit cheaply without
    //    opening a session at all.
    const exists = await EventLog.findOne({ eventId: event.eventId });
    if (exists) {
      console.log(`[CRM Worker] Skipping duplicate event: ${event.eventId}`);
      return;
    }

    // 3. Open a MongoDB session and run handler + EventLog.create atomically
    const session = await mongoose.startSession();

    try {
      await session.withTransaction(async () => {
        // Pass session into the handler so every DB write joins the transaction
        await handleCRMEvent(event, session);

        await EventLog.create(
          [{ eventId: event.eventId, type: event.type }],
          { session } // create() accepts options as second arg when given an array
        );
      });

      console.log(`[CRM Worker] Processed: ${event.type} (${event.eventId})`);
    } catch (error) {
      console.error(`[CRM Worker] Failed event ${event.eventId}:`, error);
      throw error; // Re-throw so BullMQ retries the job
    } finally {
      await session.endSession();
    }
  },
  {
    connection: getRedisClient(),
    concurrency: 5, // process up to 5 jobs in parallel
  }
);

crmWorker.on("ready",     ()        => console.log("✅ CRM Worker ready"));
crmWorker.on("active",    (job)     => console.log(`🔄 Processing job ${job.id} — ${job.data?.type}`));
crmWorker.on("completed", (job)     => console.log(`✅ Completed job ${job.id}`));
crmWorker.on("failed",    (job, err) => console.error(`❌ Job ${job?.id} failed:`, err.message));
crmWorker.on("error",     (err)     => console.error("Worker error:", err));

console.log("🚀 CRM Worker started and listening...");