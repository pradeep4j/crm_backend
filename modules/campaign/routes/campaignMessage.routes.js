import { Router } from 'express';
import {
  addMessage,
  getMessagesByCampaign,
  getMessageById,
  updateMessage,
  deleteMessage,
  reorderMessages,
} from '../controllers/campaignMessage.controller.js';

// mergeParams: true so we get :campaignId from the parent router
const router = Router({ mergeParams: true });

// POST   /campaigns/:campaignId/messages
router.post('/', addMessage);

// GET    /campaigns/:campaignId/messages
router.get('/', getMessagesByCampaign);

// PATCH  /campaigns/:campaignId/messages/reorder
// Static route must come before :messageId
router.patch('/reorder', reorderMessages);

// GET    /campaigns/:campaignId/messages/:messageId
router.get('/:messageId', getMessageById);

// PATCH  /campaigns/:campaignId/messages/:messageId
router.patch('/:messageId', updateMessage);

// DELETE /campaigns/:campaignId/messages/:messageId
router.delete('/:messageId', deleteMessage);

export default router;
