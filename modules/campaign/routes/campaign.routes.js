import { Router } from 'express';
import {
  createCampaign,
  getAllCampaigns,
  getCampaignById,
  updateCampaign,
  deleteCampaign,
  updateCampaignStatus,
} from '../controllers/campaign.controller.js';

const router = Router();

// POST   /campaigns
router.post('/', createCampaign);

// GET    /campaigns
router.get('/', getAllCampaigns);

// GET    /campaigns/:id
router.get('/:id', getCampaignById);

// PATCH  /campaigns/:id
router.patch('/:id', updateCampaign);

// DELETE /campaigns/:id
router.delete('/:id', deleteCampaign);

// PATCH  /campaigns/:id/status
router.patch('/:id/status', updateCampaignStatus);

export default router;
