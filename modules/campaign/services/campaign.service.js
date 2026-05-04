import Campaign from '../models/Campaign.js';

export const createCampaign = async (data) => {
  return Campaign.create(data);
};

export const getAllCampaigns = async (filters = {}) => {
  return Campaign.find(filters).sort({ createdAt: -1 }).lean();
};

export const getCampaignById = async (id) => {
  return Campaign.findById(id)
    .populate('segmentId', 'name estimatedSize')
    .lean();
};

export const updateCampaign = async (id, data) => {
  return Campaign.findByIdAndUpdate(id, data, { new: true, runValidators: true });
};

export const deleteCampaign = async (id) => {
  return Campaign.findByIdAndDelete(id);
};

export const updateCampaignStatus = async (id, status) => {
  return Campaign.findByIdAndUpdate(id, { status }, { new: true });
};
