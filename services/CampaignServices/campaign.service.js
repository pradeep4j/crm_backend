import mongoose from 'mongoose';
import { Campaign } from '../../models/Campaigns/campaign.model.js';
import { EmailJob } from '../../models/Campaigns/emailJob.model.js';
import { campaignQueue } from '../../queues/campaign.queue.js';

// ---------------------------------------------------------------------------
// Audience resolution
// ---------------------------------------------------------------------------
async function resolveAudience(organizationId, audienceFilter = {}) {
  const FanProfile = mongoose.model('FanProfile');

  const query = {
    organizationId, // Updated from organizerId
    deletedAt: null,
    'consent.emailOptIn': audienceFilter.requireEmailOptIn !== false ? true : { $in: [true, false] }
  };

  if (audienceFilter.rfmSegments?.length) {
    query['rfm.segment'] = { $in: audienceFilter.rfmSegments };
  }

  if (audienceFilter.statuses?.length) {
    query.status = { $in: audienceFilter.statuses };
  }

  if (audienceFilter.tags?.length) {
    query.tags = { $in: audienceFilter.tags };
  }

  if (audienceFilter.locations?.length) {
    query['location'] = {
      $elemMatch: {
        $or: audienceFilter.locations.map(loc => {
          const cond = {};
          if (loc.country) cond.country = loc.country;
          if (loc.state)   cond.state   = loc.state;
          if (loc.city)    cond.city    = loc.city;
          return cond;
        })
      }
    };
  }

  if (audienceFilter.engagementScore) {
    if (audienceFilter.engagementScore.min != null)
      query['metrics.engagementScore'] = { $gte: audienceFilter.engagementScore.min };
    if (audienceFilter.engagementScore.max != null)
      query['metrics.engagementScore'] = {
        ...query['metrics.engagementScore'],
        $lte: audienceFilter.engagementScore.max
      };
  }

  if (audienceFilter.totalSpent) {
    if (audienceFilter.totalSpent.min != null)
      query['metrics.totalSpent'] = { $gte: audienceFilter.totalSpent.min };
    if (audienceFilter.totalSpent.max != null)
      query['metrics.totalSpent'] = {
        ...query['metrics.totalSpent'],
        $lte: audienceFilter.totalSpent.max
      };
  }

  return FanProfile.find(query).select('_id email').lean();
}

// ---------------------------------------------------------------------------
// Create campaign (draft)
// ---------------------------------------------------------------------------
export async function createCampaign(organizationId, createdBy, payload) {
  const campaign = await Campaign.create({
    organizationId, // Updated
    createdBy,
    name:          payload.name,
    description:   payload.description,
    subject:       payload.subject,
    previewText:   payload.previewText,
    fromName:      payload.fromName,
    fromEmail:     payload.fromEmail,
    replyTo:       payload.replyTo,
    audienceFilter: payload.audienceFilter ?? {},
    scheduledAt:   payload.scheduledAt ?? null,
    status:        'draft'
  });

  return campaign;
}

// ---------------------------------------------------------------------------
// Update campaign (draft only)
// ---------------------------------------------------------------------------
export async function updateCampaign(organizationId, campaignId, updates) {
  const campaign = await Campaign.findOne({ _id: campaignId, organizationId, deletedAt: null });
  if (!campaign) throw new Error('Campaign not found');
  if (campaign.status !== 'draft')
    throw new Error(`Cannot edit a campaign in '${campaign.status}' status`);

  const allowed = [
    'name', 'description', 'subject', 'previewText',
    'fromName', 'fromEmail', 'replyTo', 'audienceFilter', 'scheduledAt', 'templateId'
  ];
  allowed.forEach(key => { if (updates[key] !== undefined) campaign[key] = updates[key]; });

  await campaign.save();
  return campaign;
}

// ---------------------------------------------------------------------------
// Launch campaign
// ---------------------------------------------------------------------------
export async function launchCampaign(organizationId, campaignId) {
  const campaign = await Campaign.findOne({ _id: campaignId, organizationId, deletedAt: null });
  if (!campaign) throw new Error('Campaign not found');
  if (!['draft', 'scheduled'].includes(campaign.status))
    throw new Error(`Campaign cannot be launched from '${campaign.status}' status`);

  const fans = await resolveAudience(organizationId, campaign.audienceFilter);
  if (!fans.length) throw new Error('No recipients match the audience filter');

  const jobDocs = fans.map(fan => ({
    campaignId:   campaign._id,
    organizationId, // Updated
    fanProfileId: fan._id,
    to:           fan.email,
    status:       'pending'
  }));

  await EmailJob.insertMany(jobDocs, { ordered: false });

  campaign.status         = 'sending';
  campaign.recipientCount = fans.length;
  campaign.launchedAt     = new Date();
  campaign.stats.pending  = fans.length;
  await campaign.save();

  const delay = campaign.scheduledAt
    ? Math.max(0, new Date(campaign.scheduledAt) - Date.now())
    : 0;

  await campaignQueue.add(
    'process-campaign',
    { campaignId: campaign._id.toString(), organizationId: organizationId.toString() }, // Updated
    { delay, jobId: `campaign-${campaign._id}` }
  );

  return campaign;
}

// ---------------------------------------------------------------------------
// Pause campaign
// ---------------------------------------------------------------------------
export async function pauseCampaign(organizationId, campaignId) {
  const campaign = await Campaign.findOne({ _id: campaignId, organizationId, deletedAt: null });
  if (!campaign) throw new Error('Campaign not found');
  if (campaign.status !== 'sending')
    throw new Error('Only active (sending) campaigns can be paused');

  campaign.status = 'paused';
  await campaign.save();

  const job = await campaignQueue.getJob(`campaign-${campaignId}`);
  if (job) await job.remove();

  return campaign;
}

// ---------------------------------------------------------------------------
// Resume campaign
// ---------------------------------------------------------------------------
export async function resumeCampaign(organizationId, campaignId) {
  const campaign = await Campaign.findOne({ _id: campaignId, organizationId, deletedAt: null });
  if (!campaign) throw new Error('Campaign not found');
  if (campaign.status !== 'paused')
    throw new Error('Only paused campaigns can be resumed');

  campaign.status = 'sending';
  await campaign.save();

  await campaignQueue.add(
    'process-campaign',
    { campaignId: campaign._id.toString(), organizationId: organizationId.toString() }, // Updated
    { jobId: `campaign-${campaign._id}` }
  );

  return campaign;
}

// ---------------------------------------------------------------------------
// Cancel campaign
// ---------------------------------------------------------------------------
export async function cancelCampaign(organizationId, campaignId) {
  const campaign = await Campaign.findOne({ _id: campaignId, organizationId, deletedAt: null });
  if (!campaign) throw new Error('Campaign not found');
  if (['completed', 'cancelled'].includes(campaign.status))
    throw new Error(`Campaign is already ${campaign.status}`);

  campaign.status      = 'cancelled';
  campaign.cancelledAt = new Date();
  await campaign.save();

  const job = await campaignQueue.getJob(`campaign-${campaignId}`);
  if (job) await job.remove();

  await EmailJob.updateMany(
    { campaignId, status: 'pending' },
    { $set: { status: 'failed', failureReason: 'Campaign cancelled' } }
  );

  return campaign;
}

// ---------------------------------------------------------------------------
// Get campaign with live stats
// ---------------------------------------------------------------------------
export async function getCampaign(organizationId, campaignId) {
  return Campaign.findOne({ _id: campaignId, organizationId, deletedAt: null }).lean();
}

// ---------------------------------------------------------------------------
// List campaigns (paginated)
// ---------------------------------------------------------------------------
export async function listCampaigns(organizationId, { page = 1, limit = 20, status } = {}) {
  const query = { organizationId, deletedAt: null }; // Updated
  if (status) query.status = status;

  const [campaigns, total] = await Promise.all([
    Campaign.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Campaign.countDocuments(query)
  ]);

  return { campaigns, total, page, limit, pages: Math.ceil(total / limit) };
}

// ---------------------------------------------------------------------------
// Soft delete campaign (draft only)
// ---------------------------------------------------------------------------
export async function deleteCampaign(organizationId, campaignId) {
  const campaign = await Campaign.findOne({ _id: campaignId, organizationId, deletedAt: null });
  if (!campaign) throw new Error('Campaign not found');
  if (campaign.status !== 'draft')
    throw new Error('Only draft campaigns can be deleted');

  campaign.deletedAt = new Date();
  await campaign.save();
  return { success: true };
}

// ---------------------------------------------------------------------------
// Preview audience count without launching
// ---------------------------------------------------------------------------
export async function previewAudience(organizationId, audienceFilter) {
  const fans = await resolveAudience(organizationId, audienceFilter);
  return { count: fans.length };
}