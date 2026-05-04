import CampaignSendLog from '../models/CampaignSendLog.js';

// Append-only: no update/delete exposed
export const createSendLog = async (data) => {
  return CampaignSendLog.create(data);
};

export const getLogsByCampaign = async (campaignId, { page = 1, limit = 50 } = {}) => {
  const skip = (page - 1) * limit;
  const [logs, total] = await Promise.all([
    CampaignSendLog.find({ campaignId }).skip(skip).limit(limit).sort({ createdAt: -1 }).lean(),
    CampaignSendLog.countDocuments({ campaignId }),
  ]);
  return { logs, total, page, limit };
};

export const getLogsByMessage = async (messageId, { page = 1, limit = 50 } = {}) => {
  const skip = (page - 1) * limit;
  const [logs, total] = await Promise.all([
    CampaignSendLog.find({ messageId }).skip(skip).limit(limit).sort({ createdAt: -1 }).lean(),
    CampaignSendLog.countDocuments({ messageId }),
  ]);
  return { logs, total, page, limit };
};

export const getSendLogSummary = async (campaignId) => {
  return CampaignSendLog.aggregate([
    { $match: { campaignId: new (await import('mongoose')).default.Types.ObjectId(campaignId) } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);
};
