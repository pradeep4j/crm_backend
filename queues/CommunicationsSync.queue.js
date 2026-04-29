/**
 * communicationsSync.queue.js
 *
 * BullMQ queues for the communication sync pipelines.
 */

import { Queue, QueueEvents } from "bullmq";
// Import the shared connection config you already built
import { bullMQConnection } from "./eventbriteSync.queue.js";

// ---------------------------------------------------------------------------
// Queue names — single source of truth
// ---------------------------------------------------------------------------
export const QUEUE_NAMES = {
  COMMUNICATIONS_SYNC: "communications-sync",
  WHATSAPP_MANUAL_SYNC: "whatsapp-manual-sync", // Dedicated manual queue
};

// ---------------------------------------------------------------------------
// Queue instances
// ---------------------------------------------------------------------------

// 1. Shared queue for automated, heavy background syncs (JustCall, Twilio SMS/Calls)
export const communicationsSyncQueue = new Queue(QUEUE_NAMES.COMMUNICATIONS_SYNC, {
  connection: bullMQConnection,
  defaultJobOptions: {
    attempts: 3, 
    backoff: { type: "exponential", delay: 5_000 },
    removeOnComplete: { count: 100 }, 
    removeOnFail: { count: 200 },     
  },
});

export const communicationsSyncQueueEvents = new QueueEvents(QUEUE_NAMES.COMMUNICATIONS_SYNC, {
  connection: bullMQConnection,
});


// 2. Dedicated queue for user-triggered, manual WhatsApp syncs
export const whatsappManualSyncQueue = new Queue(QUEUE_NAMES.WHATSAPP_MANUAL_SYNC, {
  connection: bullMQConnection,
  defaultJobOptions: {
    attempts: 3, 
    backoff: { type: "exponential", delay: 5_000 },
    // Keeping slightly fewer records in Redis since these are ad-hoc manual triggers
    removeOnComplete: { count: 50 }, 
    removeOnFail: { count: 100 },     
  },
});

export const whatsappManualSyncQueueEvents = new QueueEvents(QUEUE_NAMES.WHATSAPP_MANUAL_SYNC, {
  connection: bullMQConnection,
});