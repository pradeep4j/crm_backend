import CampaignAttribution from '../models/CampaignAttribution.js';

export const createAttribution = async (data) => {
  return CampaignAttribution.create(data);
};

export const getAttributionByCampaign = async (campaignId) => {
  return CampaignAttribution.find({ campaignId })
    .populate('userId', 'name email')
    .lean();
};

export const getAttributionSummary = async (campaignId) => {
  const mongoose = (await import('mongoose')).default;
  return CampaignAttribution.aggregate([
    { $match: { campaignId: new mongoose.Types.ObjectId(campaignId) } },
    {
      $group: {
        _id: '$source',
        totalAttributions: { $sum: 1 },
        uniqueUsers: { $addToSet: '$userId' },
      },
    },
    { $project: { _id: 1, totalAttributions: 1, uniqueUsers: { $size: '$uniqueUsers' } } },
  ]);
};
