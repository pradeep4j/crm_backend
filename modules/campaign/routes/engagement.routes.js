import { Router } from 'express';
import {
  upsertEngagement,
  getEngagementByCampaign,
  getEngagementSummary,
} from '../controllers/engagement.controller.js';

const router = Router();

// POST   /engagements  — upsert on open/click/convert webhook events
router.post('/', upsertEngagement);

// GET    /engagements/campaign/:campaignId
router.get('/campaign/:campaignId', getEngagementByCampaign);

// GET    /engagements/campaign/:campaignId/summary
router.get('/campaign/:campaignId/summary', getEngagementSummary);

export default router;
