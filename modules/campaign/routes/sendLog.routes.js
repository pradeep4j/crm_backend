import { Router } from 'express';
import {
  createSendLog,
  getLogsByCampaign,
  getLogsByMessage,
  getSendLogSummary,
} from '../controllers/sendLog.controller.js';

const router = Router();

// POST   /send-logs  — used internally by the send worker
router.post('/', createSendLog);

// GET    /send-logs/campaign/:campaignId
router.get('/campaign/:campaignId', getLogsByCampaign);

// GET    /send-logs/campaign/:campaignId/summary
router.get('/campaign/:campaignId/summary', getSendLogSummary);

// GET    /send-logs/message/:messageId
router.get('/message/:messageId', getLogsByMessage);

export default router;
