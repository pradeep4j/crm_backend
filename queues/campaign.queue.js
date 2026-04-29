import { Queue, Worker, QueueEvents } from 'bullmq';
import IORedis    from 'ioredis';
import { EmailJob } from '../models/Campaigns/emailJob.model.js';
import { Campaign } from '../models/Campaigns/campaign.model.js';
import { sendEmail, rewriteLinksForTracking, injectOpenPixel } from '../services/CampaignServices/ses.service.js';

// ---------------------------------------------------------------------------
// Redis connection — shared across Queue, Worker, QueueEvents
// ---------------------------------------------------------------------------
export const redisConnection = new IORedis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: null  // required by BullMQ
});


// ---------------------------------------------------------------------------
// Campaign queue
// ---------------------------------------------------------------------------
export const campaignQueue = new Queue('campaigns', { connection: redisConnection });


// ---------------------------------------------------------------------------
// Fetch the rendered HTML for a campaign.
// Today: reads from Campaign.templateId (placeholder).
// When the Template Designer is built, replace this stub with a real fetch.
// ---------------------------------------------------------------------------
async function resolveTemplateHtml(campaign) {
  if (campaign.templateId) {
    // TODO: when Template Designer is implemented, fetch from EmailTemplate model
    // const template = await EmailTemplate.findById(campaign.templateId);
    // return template.html;
  }

  // Fallback: minimal wrapper — replace with real template resolution
  return `<html><body><p>Campaign: ${campaign.name}</p></body></html>`;
}


// ---------------------------------------------------------------------------
// Worker — processes one campaign at a time, sends emails in batches
// ---------------------------------------------------------------------------
const BATCH_SIZE     = 50;   // emails per BullMQ tick
const RETRY_ATTEMPTS = 3;
const RETRY_DELAY_MS = 5000; // 5 s between retries

export const campaignWorker = new Worker(
  'campaigns',
  async (job) => {
    const { campaignId, organizerId } = job.data;

    const campaign = await Campaign.findById(campaignId);
    if (!campaign) throw new Error(`Campaign ${campaignId} not found`);
    if (campaign.status === 'paused' || campaign.status === 'cancelled') {
      return { skipped: true, reason: campaign.status };
    }

    // Fetch unresolved HTML template once per campaign processing run
    const baseHtml = await resolveTemplateHtml(campaign);

    // Process pending jobs in batches to avoid memory spikes
    let processed = 0;
    let hasMore   = true;

    while (hasMore) {
      if (campaign.status === 'paused' || campaign.status === 'cancelled') break;

      const pendingJobs = await EmailJob.find({ campaignId, status: 'pending' })
        .limit(BATCH_SIZE)
        .lean();

      if (!pendingJobs.length) { hasMore = false; break; }

      await Promise.allSettled(
        pendingJobs.map(emailJob => processSingleEmailJob(emailJob, campaign, baseHtml))
      );

      processed += pendingJobs.length;
      await job.updateProgress(Math.round((processed / campaign.recipientCount) * 100));
    }

    // Mark campaign completed if all jobs are resolved
    const pendingCount = await EmailJob.countDocuments({ campaignId, status: 'pending' });
    if (pendingCount === 0) {
      await Campaign.findByIdAndUpdate(campaignId, {
        status:      'completed',
        completedAt: new Date()
      });
    }

    return { processed };
  },
  {
    connection: redisConnection,
    concurrency: 2,
    defaultJobOptions: {
      attempts:    RETRY_ATTEMPTS,
      backoff:     { type: 'fixed', delay: RETRY_DELAY_MS },
      removeOnComplete: { count: 100 },
      removeOnFail:     { count: 200 }
    }
  }
);


// ---------------------------------------------------------------------------
// Send a single EmailJob
// ---------------------------------------------------------------------------
async function processSingleEmailJob(emailJobData, campaign, baseHtml) {
  const jobDoc = await EmailJob.findById(emailJobData._id);
  if (!jobDoc || jobDoc.status !== 'pending') return;

  try {
    // Rewrite links for tracking, then inject open pixel
    const trackedHtml = injectOpenPixel(
      rewriteLinksForTracking(baseHtml, jobDoc._id.toString(), jobDoc.links),
      jobDoc._id.toString()
    );

    const sesMessageId = await sendEmail({
      to:        jobDoc.to,
      fromName:  campaign.fromName,
      fromEmail: campaign.fromEmail,
      replyTo:   campaign.replyTo,
      subject:   campaign.subject,
      html:      trackedHtml
    });

    jobDoc.status       = 'sent';
    jobDoc.sesMessageId = sesMessageId;
    jobDoc.sentAt       = new Date();
    await jobDoc.save();

    await Campaign.updateOne(
      { _id: campaign._id },
      { $inc: { 'stats.sent': 1, 'stats.pending': -1 } }
    );

  } catch (err) {
    jobDoc.retryCount   += 1;
    jobDoc.failureReason = err.message;

    if (jobDoc.retryCount >= RETRY_ATTEMPTS) {
      jobDoc.status = 'failed';
      await Campaign.updateOne(
        { _id: campaign._id },
        { $inc: { 'stats.failed': 1, 'stats.pending': -1 } }
      );
    }

    await jobDoc.save();
    throw err; // let BullMQ retry
  }
}


// ---------------------------------------------------------------------------
// Optional: queue event listeners for debugging / logging
// ---------------------------------------------------------------------------
export const campaignQueueEvents = new QueueEvents('campaigns', { connection: redisConnection });

campaignQueueEvents.on('completed', ({ jobId }) =>
  console.log(`[BullMQ] Campaign job ${jobId} completed`)
);

campaignQueueEvents.on('failed', ({ jobId, failedReason }) =>
  console.error(`[BullMQ] Campaign job ${jobId} failed: ${failedReason}`)
);