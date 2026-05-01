import * as engagementService from '../services/engagement.service.js';

export const upsertEngagement = async (req, res) => {
  try {
    const engagement = await engagementService.upsertEngagement(req.body);
    res.json({ success: true, data: engagement });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

export const getEngagementByCampaign = async (req, res) => {
  try {
    const data = await engagementService.getEngagementByCampaign(req.params.campaignId);
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getEngagementSummary = async (req, res) => {
  try {
    const summary = await engagementService.getEngagementSummary(req.params.campaignId);
    res.json({ success: true, data: summary });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
