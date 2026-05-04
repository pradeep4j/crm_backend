import CampaignEngagement from '../models/CampaignEngagement.js';

export const upsertEngagement = async ({ campaignId, messageId, userId, ...fields }) => {
  return CampaignEngagement.findOneAndUpdate(
    { campaignId, messageId, userId },
    { $set: { ...fields, updatedAt: new Date() } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
};

export const getEngagementByCampaign = async (campaignId) => {
  return CampaignEngagement.find({ campaignId }).lean();
};

export const getEngagementSummary = async (campaignId) => {
  const mongoose = (await import('mongoose')).default;
  return CampaignEngagement.aggregate([
    { $match: { campaignId: new mongoose.Types.ObjectId(campaignId) } },
    {
      $group: {
        _id: '$messageId',
        totalOpened:    { $sum: { $cond: ['$opened', 1, 0] } },
        totalClicked:   { $sum: { $cond: ['$clicked', 1, 0] } },
        totalConverted: { $sum: { $cond: ['$converted', 1, 0] } },
        totalRevenue:   { $sum: '$conversionValue' },
        count:          { $sum: 1 },
      },
    },
  ]);
};
