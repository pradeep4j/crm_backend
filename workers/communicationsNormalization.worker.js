/**
 * workers/communicationsNormalization.worker.js
 *
 * BullMQ worker for normalizing raw communications logs into Master collections.
 *
 * Job types (job.name):
 *   'normalize-comms' — Normalize CallLogs/SmsLogs → MasterCalls/MasterSms
 *
 * Job payload: 
 * {
 *   userId: string,
 *   organizationId: string,
 *   provider: 'justcall' | 'twilio',
 *   callLogIds: string[],
 *   smsLogIds: string[]
 * }
 */

import '../config/db.js';

import { Worker } from 'bullmq';
import { bullMQConnection } from '../queues/eventbriteSync.queue.js';
import { COMMS_NORMALIZATION_QUEUE_NAME } from '../queues/commsNormalization.queue.js';
import { connectDB } from '../config/db.js';
import {
  handleJustCallNormalization,
  handleTwilioNormalization,
} from '../modules/communications/handlers/normalization.handlers.js';

await connectDB();

// ─── Job router ───────────────────────────────────────────────────────────────

async function processJob(job) {
  const { provider, userId } = job.data;

  console.log(
    `[Comms Normalization Worker] Processing '${job.name}' for provider: ${provider} — user ${userId}`
  );

  switch (provider) {
    case 'justcall':
      return await handleJustCallNormalization(job);
    case 'twilio':
      return await handleTwilioNormalization(job);
    default:
      throw new Error(
        `[Comms Normalization Worker] Unknown provider: "${provider}"`
      );
  }
}

// ─── Worker instance ──────────────────────────────────────────────────────────

const worker = new Worker(
  COMMS_NORMALIZATION_QUEUE_NAME,
  async (job) => {
    try {
      return await processJob(job);
    } catch (err) {
      console.error(
        `[Comms Normalization Worker] Job "${job.name}" failed for ${job.data.provider} — user ${job.data.userId}`,
        err
      );
      throw err;
    }
  },
  {
    connection: bullMQConnection,
    concurrency: 4, // Higher than enrichment — no external API calls, just DB transforms
    limiter: {
      max: 8,
      duration: 60_000,
    },
  }
);

// ─── Worker event hooks ───────────────────────────────────────────────────────

worker.on('completed', (job) => {
  console.log(
    `[Comms Normalization Worker] Job ${job.id} ("${job.name}") completed. Result:`,
    job.returnvalue
  );
});

worker.on('failed', (job, err) => {
  console.error(
    `[Comms Normalization Worker] Job ${job?.id} ("${job?.name}") failed ` +
      `after ${job?.attemptsMade} attempts: ${err.message}`
  );
});

worker.on('stalled', (jobId) => {
  console.warn(
    `[Comms Normalization Worker] Job ${jobId} stalled — will be re-queued by BullMQ.`
  );
});

worker.on('error', (err) => {
  console.error('[Comms Normalization Worker] Worker-level error:', err);
});

console.log('[Comms Normalization Worker] Ready. Waiting for jobs...');

export default worker;
