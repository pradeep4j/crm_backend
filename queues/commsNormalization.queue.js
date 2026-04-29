/**
 * queues/commsNormalization.queue.js
 *
 * BullMQ queue for normalizing raw CallLogs and SmsLogs into
 * MasterCalls and MasterSms collections.
 *
 * Job payload shape:
 * {
 *   userId:           string,      // owner of raw logs
 *   organizationId:   string,      // tenant
 *   provider:         string,      // 'justcall' | 'twilio'
 *   callLogIds:       string[],    // raw CallLog _ids to normalize
 *   smsLogIds:        string[],    // raw SmsLog _ids to normalize
 * }
 */

import { Queue, QueueEvents } from 'bullmq';
import { bullMQConnection } from './eventbriteSync.queue.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const COMMS_NORMALIZATION_QUEUE_NAME = 'comms-normalization';

/** Max records per normalization job. Keeps transformation fast + Redis payload small. */
export const NORMALIZATION_BATCH_SIZE = 50;

// ---------------------------------------------------------------------------
// Queue instance
// ---------------------------------------------------------------------------

export const commsNormalizationQueue = new Queue(COMMS_NORMALIZATION_QUEUE_NAME, {
  connection: bullMQConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 2_000 },
    removeOnComplete: { count: 200 },
    removeOnFail: { count: 500 },
  },
});

// ---------------------------------------------------------------------------
// QueueEvents
// ---------------------------------------------------------------------------

export const commsNormalizationQueueEvents = new QueueEvents(
  COMMS_NORMALIZATION_QUEUE_NAME,
  { connection: bullMQConnection }
);

// ---------------------------------------------------------------------------
// Producer helper
// ---------------------------------------------------------------------------

/**
 * Splits raw log IDs into NORMALIZATION_BATCH_SIZE chunks and enqueues jobs.
 *
 * @param {string}   userId
 * @param {string}   organizationId
 * @param {string}   provider          — 'justcall' | 'twilio'
 * @param {string[]} callLogIds        — raw CallLog _ids
 * @param {string[]} smsLogIds         — raw SmsLog _ids
 * @returns {Promise<number>}           number of jobs enqueued
 */
export async function enqueueNormalizationBatches(
  userId,
  organizationId,
  provider,
  callLogIds = [],
  smsLogIds = []
) {
  // Deduplicate
  const uniqueCallIds = [...new Set(callLogIds.filter(Boolean))];
  const uniqueSmsIds = [...new Set(smsLogIds.filter(Boolean))];

  if (uniqueCallIds.length === 0 && uniqueSmsIds.length === 0) return 0;

  const jobs = [];

  // Create jobs: batch calls and sms together up to NORMALIZATION_BATCH_SIZE
  let callIdx = 0;
  let smsIdx = 0;

  while (callIdx < uniqueCallIds.length || smsIdx < uniqueSmsIds.length) {
    const remaining = uniqueCallIds.length - callIdx + uniqueSmsIds.length - smsIdx;
    if (remaining === 0) break;

    const callBatch = uniqueCallIds.slice(callIdx, callIdx + NORMALIZATION_BATCH_SIZE);
    const smsBatch = uniqueSmsIds.slice(smsIdx, smsIdx + NORMALIZATION_BATCH_SIZE);

    // If we have more records than fit in this batch, split appropriately
    if (callBatch.length + smsBatch.length > NORMALIZATION_BATCH_SIZE) {
      const callCount = Math.min(callBatch.length, NORMALIZATION_BATCH_SIZE);
      smsBatch.length = Math.min(smsBatch.length, NORMALIZATION_BATCH_SIZE - callCount);
    }

    jobs.push({
      name: 'normalize-comms',
      data: {
        userId,
        organizationId,
        provider,
        callLogIds: callBatch,
        smsLogIds: smsBatch,
      },
    });

    callIdx += callBatch.length;
    smsIdx += smsBatch.length;
  }

  if (jobs.length === 0) return 0;

  await commsNormalizationQueue.addBulk(jobs);

  console.log(
    `[CommsNormalization] Enqueued ${jobs.length} batch job(s) ` +
    `covering ${uniqueCallIds.length} calls + ${uniqueSmsIds.length} SMS ` +
    `— provider: ${provider}, user: ${userId}`
  );

  return jobs.length;
}
