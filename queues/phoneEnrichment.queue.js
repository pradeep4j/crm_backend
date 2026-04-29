/**
 * queues/phoneEnrichment.queue.js
 *
 * Dedicated BullMQ queue for enriching contact_name and location
 * on CallLog and SmsLog records, using FanProfile and Order collections
 * as the source of truth.
 *
 * Job payload shape:
 * {
 *   userId:         string,   // owner of the CallLog/SmsLog records
 *   organizationId: string,   // for FanProfile + Order lookups
 *   numbers:        string[], // deduplicated E.164 phone numbers (max BATCH_SIZE)
 * }
 */

import { Queue, QueueEvents } from 'bullmq';
import { bullMQConnection } from './eventbriteSync.queue.js';

// ---------------------------------------------------------------------------
// Constants — single source of truth for consumers and producers
// ---------------------------------------------------------------------------

export const PHONE_ENRICHMENT_QUEUE_NAME = 'phone-enrichment';

/** Max phone numbers per job. Keeps each job fast and Redis payload small. */
export const ENRICHMENT_BATCH_SIZE = 150;

// ---------------------------------------------------------------------------
// Queue instance
// ---------------------------------------------------------------------------

export const phoneEnrichmentQueue = new Queue(PHONE_ENRICHMENT_QUEUE_NAME, {
  connection: bullMQConnection,
  defaultJobOptions: {
    attempts: 4,
    backoff: { type: 'exponential', delay: 3_000 },
    removeOnComplete: { count: 200 },
    removeOnFail:     { count: 500 },
  },
});

// ---------------------------------------------------------------------------
// QueueEvents — for monitoring / awaiting in tests
// ---------------------------------------------------------------------------

export const phoneEnrichmentQueueEvents = new QueueEvents(
  PHONE_ENRICHMENT_QUEUE_NAME,
  { connection: bullMQConnection }
);

// ---------------------------------------------------------------------------
// Producer helper for Master collection-based enrichment
// ---------------------------------------------------------------------------

/**
 * Enqueues enrichment jobs from MasterCalls and MasterSms records
 * with status: 'pending'.
 *
 * Called by normalization worker after completing normalization batches.
 *
 * @param {string}   userId
 * @param {string}   organizationId
 * @param {string[]} masterCallIds    — MasterCall _ids with pending status
 * @param {string[]} masterSmsIds     — MasterSms _ids with pending status
 * @returns {Promise<number>}          number of jobs enqueued
 */
export async function enqueueEnrichmentBatchesFromMaster(
  userId,
  organizationId,
  masterCallIds = [],
  masterSmsIds = []
) {
  const uniqueCallIds = [...new Set(masterCallIds.filter(Boolean))];
  const uniqueSmsIds = [...new Set(masterSmsIds.filter(Boolean))];

  if (uniqueCallIds.length === 0 && uniqueSmsIds.length === 0) return 0;

  const jobs = [];

  // Batch master records together (similar to number batching)
  const allIds = [...uniqueCallIds, ...uniqueSmsIds];
  for (let i = 0; i < allIds.length; i += ENRICHMENT_BATCH_SIZE) {
    const batch = allIds.slice(i, i + ENRICHMENT_BATCH_SIZE);

    // Separate calls and SMS within this batch
    const callsInBatch = batch.filter((_, idx) => idx < uniqueCallIds.length);
    const smsInBatch = batch.filter((_, idx) => idx >= uniqueCallIds.length);

    jobs.push({
      name: 'enrich-master-records',
      data: {
        userId,
        organizationId,
        masterCallIds: callsInBatch,
        masterSmsIds: smsInBatch,
      },
    });
  }

  if (jobs.length === 0) return 0;

  await phoneEnrichmentQueue.addBulk(jobs);

  console.log(
    `[PhoneEnrichment] Enqueued ${jobs.length} master-record enrichment job(s) ` +
    `covering ${uniqueCallIds.length} calls + ${uniqueSmsIds.length} SMS — user ${userId}`
  );

  return jobs.length;
}