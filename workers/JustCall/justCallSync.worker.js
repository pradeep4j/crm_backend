/**
 * workers/justCallSync.worker.js
 *
 * BullMQ worker for JustCall sync jobs.
 *
 * Job types (job.name):
 *   'full-sync'        — Pull all historical calls + SMS (triggered on finalize)
 *   'incremental-sync' — Pull only records since the last cursor (triggered by cron)
 *
 * Job payload: { userId: string, organizationId: string }
 */

import '../../config/db.js';

import { Worker } from 'bullmq';
import { bullMQConnection } from '../../queues/eventbriteSync.queue.js';
import { QUEUE_NAMES } from '../../queues/CommunicationsSync.queue.js';
import { connectDB } from '../../config/db.js';
import { handleJustCallSync, handleTwilioSync } from '../../modules/communications/handlers/communications.handlers.js';

await connectDB();

// ─── Job router ───────────────────────────────────────────────────────────────

async function processJob(job) {
  const { provider, userId } = job.data;

  console.log(`[Comms Worker] Received '${job.name}' job for provider: ${provider} — user ${userId}`);

  switch (provider) {
    case 'justcall':
      return await handleJustCallSync(job);
    case 'twilio':
      return await handleTwilioSync(job);
    default:
      throw new Error(`[Comms Worker] Unknown provider defined in job data: "${provider}"`);
  }
}

// ─── Worker instance ──────────────────────────────────────────────────────────

const worker = new Worker(
  QUEUE_NAMES.COMMUNICATIONS_SYNC,
  async (job) => {
    try {
      return await processJob(job);
    } catch (err) {
      // You'll need a shared way to set sync status, or handle it inside the provider logic
      console.error(`[Comms Worker] Job "${job.name}" failed for ${job.data.provider} — user ${job.data.userId}`, err);
      throw err; 
    }
  },
  {
    connection: bullMQConnection,
    concurrency: 2, // Bumped concurrency slightly since it's a shared queue now
    limiter: {
      max: 5,       
      duration: 60_000, 
    },
  }
);

// ─── Worker event hooks ───────────────────────────────────────────────────────

worker.on('completed', (job) => {
  console.log(`[JustCall Worker] Job ${job.id} ("${job.name}") completed.`);
});

worker.on('failed', (job, err) => {
  console.error(`[JustCall Worker] Job ${job?.id} ("${job?.name}") failed after ${job?.attemptsMade} attempts: ${err.message}`);
});

worker.on('stalled', (jobId) => {
  console.warn(`[JustCall Worker] Job ${jobId} stalled — will be re-queued by BullMQ.`);
});

worker.on('error', (err) => {
  console.error('[JustCall Worker] Worker-level error:', err);
});

console.log('[JustCall Worker] Ready. Waiting for jobs...');

export default worker;