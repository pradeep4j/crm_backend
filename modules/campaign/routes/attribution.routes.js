import { Router } from 'express';
import {
  createAttribution,
  getAttributionByCampaign,
  getAttributionSummary,
} from '../controllers/attribution.controller.js';

const router = Router();

// POST   /attributions
router.post('/', createAttribution);

// GET    /attributions/campaign/:campaignId
router.get('/campaign/:campaignId', getAttributionByCampaign);

// GET    /attributions/campaign/:campaignId/summary
router.get('/campaign/:campaignId/summary', getAttributionSummary);

export default router;
