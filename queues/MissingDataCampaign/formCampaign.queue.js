/**
 * campaignLinkQueue.js
 *
 * BullMQ queue that holds one job per CampaignLink that needs a
 * WhatsApp form-link message sent.
 *
 * Usage — drop this into generateFormUrl() after the bulkWrite inserts:
 *
 *   import { enqueueCampaignLinks } from '../queues/campaignLinkQueue.js';
 *
 *   if (inserts.length) {
 *     const insertResult = await CampaignLink.bulkWrite(inserts, { ordered: false });
 *     createdCount       = insertResult.insertedCount;
 *
 *     await enqueueCampaignLinks(inserts, organizationId);  // ← replaces TODO
 *   }
 */

import { Queue, QueueEvents } from 'bullmq';
import { bullMQConnection } from '../eventbriteSync.queue.js';

// ─── Queue ────────────────────────────────────────────────────────────────────

export const CAMPAIGN_LINK_QUEUE = 'campaign-link-dispatch';

export const campaignLinkQueue = new Queue(CAMPAIGN_LINK_QUEUE, {
  connection: bullMQConnection,
  defaultJobOptions: {
    attempts:    3,
    backoff: {
      type:  'exponential',
      delay: 5_000, // 5 s → 10 s → 20 s
    },
    removeOnComplete: { count: 500 },   // keep last 500 completed jobs for audit
    removeOnFail:     { count: 1_000 }, // keep last 1 000 failed jobs for debugging
  },
});

// ─── Enqueue helper ───────────────────────────────────────────────────────────

/**
 * Enqueues one BullMQ job per inserted CampaignLink document.
 *
 * @param {Array}    inserts        - The `inserts` array built in generateFormUrl
 *                                   (each element is a bulkWrite insertOne op)
 * @param {ObjectId} organizationId - Passed through so the worker can look up
 *                                   the right TwilioAccount
 */
export async function enqueueCampaignLinks(inserts, organizationId) {
  if (!inserts.length) return;

  const jobs = inserts.map(op => {
    const doc = op.insertOne.document;

    return {
      name: 'send-form-link',

      // Everything the worker needs — no DB reads required before sending
      data: {
        organizationId: organizationId.toString(),
        fan_id:         doc.fan_id.toString(),
        link_token:     doc.link_token,
        campaign_id:    doc.campaign_id?.toString() || process.env.WA_FORM_LINK_TEMPLATE_SID,
        medium:         doc.medium,                   // 'whatsapp'
        recipient:      doc.recipient,                // { phone, whatsapp }
        jwt_token:      doc.jwt_token,                // full signed JWT (used to build the URL)
        expires_at:     doc.expires_at.toISOString(),
        missing_fields: doc.missing_fields,
      },

      opts: {
        // Spread fan_id into jobId so duplicate jobs are naturally deduplicated
        // if generateFormUrl is accidentally called twice for the same fan.
        jobId: `cl-${doc.fan_id}-${doc.link_token}`,
      },
    };
  });

  await campaignLinkQueue.addBulk(jobs);
}