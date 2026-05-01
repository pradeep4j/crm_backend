import * as attributionService from '../services/attribution.service.js';

export const createAttribution = async (req, res) => {
  try {
    const attribution = await attributionService.createAttribution(req.body);
    res.status(201).json({ success: true, data: attribution });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

export const getAttributionByCampaign = async (req, res) => {
  try {
    const data = await attributionService.getAttributionByCampaign(req.params.campaignId);
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getAttributionSummary = async (req, res) => {
  try {
    const summary = await attributionService.getAttributionSummary(req.params.campaignId);
    res.json({ success: true, data: summary });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
