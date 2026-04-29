/**
 * workers/whatsappSync.worker.js
 *
 * BullMQ worker that consumes synchronization jobs from the whatsappSync queue.
 *
 * IMPORTANT: This worker ONLY focuses on importing WhatsApp communication logs
 * from third-party providers (Twilio, JustCall) into the Source of Truth Vault.
 *
 * Job type (only one supported now):
 * 'whatsapp-manual-sync' — Fetch new messages based on the last synced cursor.
 * Payload: { provider: 'twilio', channel: 'whatsapp', userId, organizationId, ourNumber, lastSyncedAt }
 * Updates: WhatsappSyncState collection (cursor tracking)
 * Inserts: WhatsAppMessage collection (raw source of truth & inbox model)
 *
 * Concurrency: 3 jobs in parallel (safeguards against provider rate limits)
 */

import '../../config/db.js';

import { Worker } from 'bullmq';
import { connectDB } from '../../config/db.js';
import { bullMQConnection } from '../../queues/eventbriteSync.queue.js';
import { QUEUE_NAMES } from '../../queues/CommunicationsSync.queue.js';
import { handleTwilioWhatsappSync } from '../../modules/communications/handlers/whatsappSyncHandler.js';

await connectDB();

// ─── Job processor ────────────────────────────────────────────────────────────

async function processJob(job) {
  const { userId, organizationId, provider, ourNumber } = job.data;

  if (!userId || !organizationId) {
    throw new Error('[WhatsAppSync] Job missing userId or organizationId');
  }

  // Handle 'whatsapp-manual-sync' job type
  if (job.name === 'whatsapp-manual-sync') {
    if (!ourNumber) {
      console.warn(`[WhatsAppSync] Job ${job.id} has no ourNumber — skipping`);
      return { success: false, totalSynced: 0, reason: 'Missing ourNumber' };
    }

    console.log(
      `[WhatsAppSync] Processing sync for number ${ourNumber} (provider: ${provider}) — ` +
      `user ${userId} | job ${job.id}`
    );

    await job.updateProgress(10);

    let result;
    
    // Route to the appropriate provider handler
    if (provider === 'twilio') {
      result = await handleTwilioWhatsappSync(job);
    } else if (provider === 'justcall') {
      // Placeholder for Phase 2: JustCall Integration
      throw new Error(`[WhatsAppSync] DEPRECATED/UNIMPLEMENTED: JustCall WhatsApp sync is not yet active.`);
    } else {
      throw new Error(`[WhatsAppSync] Unknown provider: "${provider}"`);
    }

    await job.updateProgress(100);

    return result;
  }

  throw new Error(`[WhatsAppSync] Unknown job name: "${job.name}"`);
}

// ─── Worker instance ──────────────────────────────────────────────────────────

const worker = new Worker(
  QUEUE_NAMES.WHATSAPP_MANUAL_SYNC,
  async (job) => {
    try {
      return await processJob(job);
    } catch (err) {
      console.error(
        `[WhatsAppSync] Job ${job.id} failed — ` +
        `user ${job.data?.userId} | attempt ${job.attemptsMade}`,
        err
      );
      throw err; // re-throw so BullMQ retries per defaultJobOptions
    }
  },
  {
    connection: bullMQConnection,
    concurrency: 3, // 3 specific numbers synced in parallel
  }
);

// ─── Worker event hooks ───────────────────────────────────────────────────────

worker.on('completed', (job, result) => {
  console.log(
    `[WhatsAppSync] Job ${job.id} completed — ` +
    `Number: ${result?.ourNumber ?? 'Unknown'} | New messages synced: ${result?.totalSynced ?? 0}`
  );
});

worker.on('failed', (job, err) => {
  console.error(
    `[WhatsAppSync] Job ${job?.id} failed after ${job?.attemptsMade} attempt(s): ${err.message}`
  );
});

worker.on('stalled', (jobId) => {
  console.warn(`[WhatsAppSync] Job ${jobId} stalled — will be re-queued by BullMQ`);
});

worker.on('error', (err) => {
  console.error('[WhatsAppSync] Worker-level error:', err);
});

console.log('[WhatsAppSync Worker] Ready. Waiting for jobs...');

export default worker;