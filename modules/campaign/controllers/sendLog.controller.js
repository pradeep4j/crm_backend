import * as sendLogService from '../services/sendLog.service.js';

export const createSendLog = async (req, res) => {
  try {
    const log = await sendLogService.createSendLog(req.body);
    res.status(201).json({ success: true, data: log });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

export const getLogsByCampaign = async (req, res) => {
  try {
    const { page, limit } = req.query;
    const result = await sendLogService.getLogsByCampaign(req.params.campaignId, {
      page: parseInt(page) || 1,
      limit: parseInt(limit) || 50,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getLogsByMessage = async (req, res) => {
  try {
    const { page, limit } = req.query;
    const result = await sendLogService.getLogsByMessage(req.params.messageId, {
      page: parseInt(page) || 1,
      limit: parseInt(limit) || 50,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getSendLogSummary = async (req, res) => {
  try {
    const summary = await sendLogService.getSendLogSummary(req.params.campaignId);
    res.json({ success: true, data: summary });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
