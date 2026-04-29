import express from 'express';
import {
  getInstagramStatus,
  getInstagramAuthUrl,
  disconnectInstagram,
  getInstagramAccounts,
  getInstagramMedia,
  getMediaComments,
  replyToComment,
  removeComment,
  toggleHideComment,
  getConversations,
  getConversation,
  replyToDM,
  getAccountInsights,
  getMediaInsights,
  convertToLead,
  getInstagramLeads,
} from '../../controllers/integrations/instagram.controller.js';

import { protect, requireEmailVerification } from '../../middleware/auth.middleware.js';

const router = express.Router();

// ── Connection ────────────────────────────────
router.get('/status',     protect, requireEmailVerification, getInstagramStatus);
router.get('/auth-url',   protect, requireEmailVerification, getInstagramAuthUrl);
router.post('/disconnect', protect, requireEmailVerification, disconnectInstagram);

// ── Accounts ──────────────────────────────────
router.get('/accounts', protect, getInstagramAccounts);

// ── Media & Posts ─────────────────────────────
router.get('/accounts/:accountId/media', protect, getInstagramMedia);
router.get('/accounts/:accountId/media/:mediaId/insights', protect, getMediaInsights);

// ── Comments ──────────────────────────────────
router.get('/accounts/:accountId/media/:mediaId/comments', protect, getMediaComments);
router.post('/accounts/:accountId/media/:mediaId/comments/:commentId/reply', protect, replyToComment);
router.delete('/accounts/:accountId/comments/:commentId', protect, removeComment);
router.post('/accounts/:accountId/comments/:commentId/hide', protect, toggleHideComment);

// ── DMs / Conversations ───────────────────────
router.get('/accounts/:accountId/conversations', protect, getConversations);
router.get('/accounts/:accountId/conversations/:conversationId', protect, getConversation);
router.post('/accounts/:accountId/conversations/:conversationId/reply', protect, replyToDM);

// ── Insights ──────────────────────────────────
router.get('/accounts/:accountId/insights', protect, getAccountInsights);

// ── Leads ─────────────────────────────────────
router.get('/accounts/:accountId/leads', protect, getInstagramLeads);
router.post('/accounts/:accountId/leads', protect, convertToLead);

export default router;