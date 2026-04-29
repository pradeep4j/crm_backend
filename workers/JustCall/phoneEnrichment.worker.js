/**
 * workers/phoneEnrichment.worker.js
 *
 * BullMQ worker that consumes enrichment jobs from the phoneEnrichment queue.
 *
 * IMPORTANT: This worker ONLY enriches Master collections (MasterCalls/MasterSms).
 * Raw CallLog and SmsLog records are NEVER modified—they remain as pure audit records.
 *
 * Job type (only one supported now):
 *   'enrich-master-records' — Enrich MasterCalls/MasterSms by linking FanProfile
 *     Payload: { userId, organizationId, masterCallIds: string[], masterSmsIds: string[] }
 *     Updates: fanProfileId, enrichmentStatus ('enriching' → 'enriched')
 *     Does NOT modify: raw CallLog/TwilioLogs collections
 *
 * Pipeline: Sync (raw logs) → Normalization (Master collections) → Enrichment (Master + FanProfile)
 *
 * Concurrency: 3 jobs in parallel (each fans out into multiple DB queries)
 */

import '../../config/db.js';

import { Worker } from 'bullmq';
import { connectDB }            from '../../config/db.js';
import { bullMQConnection }     from '../../queues/eventbriteSync.queue.js';
import { PHONE_ENRICHMENT_QUEUE_NAME } from '../../queues/phoneEnrichment.queue.js';
import { enrichPhoneNumbersAndUpdateMaster } from '../../modules/communications/phoneEnrichment.service.js';

await connectDB();

// ─── Job processor ────────────────────────────────────────────────────────────

async function processJob(job) {
  const { userId, organizationId } = job.data;

  if (!userId || !organizationId) {
    throw new Error('[PhoneEnrichment] Job missing userId or organizationId');
  }

  // IMPORTANT: Legacy 'enrich-numbers' job type is NO LONGER supported.
  // Raw CallLog and SmsLog records are never modified; only Master collections are enriched.
  if (job.name === 'enrich-numbers') {
    throw new Error(
      `[PhoneEnrichment] DEPRECATED: Job type 'enrich-numbers' is no longer supported. ` +
      `This job type modifies raw CallLog/SmsLog records. ` +
      `Use 'enrich-master-records' instead (which only updates MasterCalls/MasterSms). ` +
      `Job ID: ${job.id}`
    );
  }

  // Handle 'enrich-master-records' job type
  if (job.name === 'enrich-master-records') {
    const { masterCallIds, masterSmsIds } = job.data;

    if (
      (!Array.isArray(masterCallIds) || masterCallIds.length === 0) &&
      (!Array.isArray(masterSmsIds) || masterSmsIds.length === 0)
    ) {
      console.warn(`[PhoneEnrichment] Job ${job.id} has no master IDs — skipping`);
      return { matched: 0, updated: 0, recordsEnriched: 0 };
    }

    const totalIds = (masterCallIds?.length || 0) + (masterSmsIds?.length || 0);
    console.log(
      `[PhoneEnrichment] Processing ${totalIds} master records ` +
      `(${masterCallIds?.length || 0} calls + ${masterSmsIds?.length || 0} SMS) — ` +
      `user ${userId} | job ${job.id}`
    );

    await job.updateProgress(10);
    const result = await enrichPhoneNumbersAndUpdateMaster(
      userId,
      organizationId,
      masterCallIds,
      masterSmsIds
    );
    await job.updateProgress(100);

    return result;
  }

  throw new Error(`[PhoneEnrichment] Unknown job name: "${job.name}"`);
}

// ─── Worker instance ──────────────────────────────────────────────────────────

const worker = new Worker(
  PHONE_ENRICHMENT_QUEUE_NAME,
  async (job) => {
    try {
      return await processJob(job);
    } catch (err) {
      console.error(
        `[PhoneEnrichment] Job ${job.id} failed — ` +
        `user ${job.data?.userId} | attempt ${job.attemptsMade}`,
        err
      );
      throw err; // re-throw so BullMQ retries per defaultJobOptions
    }
  },
  {
    connection:  bullMQConnection,
    concurrency: 3, // 3 batches in parallel
  }
);

// ─── Worker event hooks ───────────────────────────────────────────────────────

worker.on('completed', (job, result) => {
  console.log(
    `[PhoneEnrichment] Job ${job.id} completed — ` +
    `matched: ${result?.matched ?? 0} | updated: ${result?.updated ?? 0} records`
  );
});

worker.on('failed', (job, err) => {
  console.error(
    `[PhoneEnrichment] Job ${job?.id} failed after ${job?.attemptsMade} attempt(s): ${err.message}`
  );
});

worker.on('stalled', (jobId) => {
  console.warn(`[PhoneEnrichment] Job ${jobId} stalled — will be re-queued by BullMQ`);
});

worker.on('error', (err) => {
  console.error('[PhoneEnrichment] Worker-level error:', err);
});

console.log('[PhoneEnrichment Worker] Ready. Waiting for jobs...');

export default worker;