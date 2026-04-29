/**
 * modules/communications/services/enrichmentDispatch.service.js
 *
 * Service for dispatching enrichment jobs from MasterCalls and MasterSms collections
 * after normalization is complete.
 */

import { MasterCall } from '../../../models/MasterCalls.model.js';
import { MasterSms } from '../../../models/MasterSms.model.js';
import { enqueueEnrichmentBatchesFromMaster } from '../../../queues/phoneEnrichment.queue.js';

/**
 * Dispatch enrichment jobs for all pending MasterCalls and MasterSms records.
 *
 * Called after normalization completes. Fetches all pending records,
 * extracts contact numbers, and queues enrichment batches.
 *
 * Updates records' status to 'enriching' before returning.
 *
 * @param {string}   userId
 * @param {string}   organizationId
 * @param {Date}     sinceDate        (optional) Only enrich records created since this date
 * @returns {Promise<{ jobsEnqueued: number, recordsUpdated: number }>}
 */
export async function dispatchEnrichmentJobsFromMaster(userId, organizationId, sinceDate = null) {
  try {
    // ─── Query pending records ────────────────────────────────────────

    const query = {
      userId,
      enrichmentStatus: 'pending',
    };

    // Include sinceDate filter if provided
    if (sinceDate) {
      query.createdAt = { $gte: sinceDate };
    }

    const masterCalls = await MasterCall.find(query, { _id: 1 }).lean();
    const masterSms = await MasterSms.find(query, { _id: 1 }).lean();

    const masterCallIds = masterCalls.map((doc) => doc._id.toString());
    const masterSmsIds = masterSms.map((doc) => doc._id.toString());

    if (masterCallIds.length === 0 && masterSmsIds.length === 0) {
      console.log(`[Enrichment Dispatch] No pending records to enrich — user ${userId}`);
      return { jobsEnqueued: 0, recordsUpdated: 0 };
    }

    // ─── Update status to 'enriching' ─────────────────────────────────

    const callUpdateResult = masterCallIds.length
      ? await MasterCall.updateMany(
          { _id: { $in: masterCallIds } },
          { $set: { enrichmentStatus: 'enriching' } }
        )
      : { modifiedCount: 0 };

    const smsUpdateResult = masterSmsIds.length
      ? await MasterSms.updateMany(
          { _id: { $in: masterSmsIds } },
          { $set: { enrichmentStatus: 'enriching' } }
        )
      : { modifiedCount: 0 };

    const recordsUpdated = callUpdateResult.modifiedCount + smsUpdateResult.modifiedCount;

    // ─── Enqueue enrichment jobs ──────────────────────────────────────

    const jobsEnqueued = await enqueueEnrichmentBatchesFromMaster(
      userId,
      organizationId,
      masterCallIds,
      masterSmsIds
    );

    console.log(
      `[Enrichment Dispatch] Dispatched enrichment — user ${userId} ` +
      `| calls: ${masterCallIds.length} | sms: ${masterSmsIds.length} ` +
      `| jobs: ${jobsEnqueued} | records updated: ${recordsUpdated}`
    );

    return { jobsEnqueued, recordsUpdated };
  } catch (err) {
    console.error(`[Enrichment Dispatch] Failed to dispatch enrichment — user ${userId}:`, err);
    throw err;
  }
}
