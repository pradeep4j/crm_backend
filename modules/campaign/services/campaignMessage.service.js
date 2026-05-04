import CampaignMessage from '../models/CampaignMessage.js';

export const addMessage = async (data) => {
  return CampaignMessage.create(data);
};

export const getMessagesByCampaign = async (campaignId) => {
  return CampaignMessage.find({ campaignId })
    .sort({ order: 1 })
    .populate('templateId', 'name version')
    .lean();
};

export const getMessageById = async (id) => {
  return CampaignMessage.findById(id).populate('templateId').lean();
};

export const updateMessage = async (id, data) => {
  return CampaignMessage.findByIdAndUpdate(id, data, { new: true, runValidators: true });
};

export const deleteMessage = async (id) => {
  return CampaignMessage.findByIdAndDelete(id);
};

export const reorderMessages = async (campaignId, orderedIds) => {
  // orderedIds: array of messageIds in desired order
  const ops = orderedIds.map((msgId, index) => ({
    updateOne: {
      filter: { _id: msgId, campaignId },
      update: { $set: { order: index + 1 } },
    },
  }));
  return CampaignMessage.bulkWrite(ops);
};
