/**
 * whatsapp.routes.js
 *
 * Mounts all /api/whatsapp/* endpoints.
 * All routes require an authenticated session (authMiddleware).
 *
 * Usage in app.js / server.js:
 *   import whatsappRouter from './routes/whatsapp.routes.js';
 *   app.use('/api/whatsapp', whatsappRouter);
 */

import { Router } from 'express'; // your existing JWT/session guard
import {
  getWhatsAppEligibility,
  getWhatsAppTemplates,
  getWhatsAppCampaigns,
  createWhatsAppCampaign,
  getWhatsAppConversations,
  getWhatsAppThread,
  sendWhatsAppMessage,
  markConversationRead,
  syncWhatsAppLogs,
} from './controllers/whatsapp.controller.js';

const router = Router();

// ── Eligibility ───────────────────────────────────────────────────────────────
// GET /api/whatsapp/eligibility?organizationId=...
router.get('/eligibility', getWhatsAppEligibility);

// ── Templates ─────────────────────────────────────────────────────────────────
// GET /api/whatsapp/templates
router.get('/templates', getWhatsAppTemplates);

// ── Campaigns ─────────────────────────────────────────────────────────────────
// GET  /api/whatsapp/campaigns
// POST /api/whatsapp/campaigns
router.get('/campaigns',  getWhatsAppCampaigns);
router.post('/campaigns', createWhatsAppCampaign);

// ── Inbox — Conversations ─────────────────────────────────────────────────────
// GET /api/whatsapp/conversations?fromNumber=+1...&page=1&per_page=30&search=...
router.get('/conversations', getWhatsAppConversations);

// ── Inbox — Thread ────────────────────────────────────────────────────────────
// GET /api/whatsapp/conversations/:contactNumber/messages?fromNumber=+1...
router.get('/conversations/:contactNumber/messages', getWhatsAppThread);

// ── Inbox — Mark Read ─────────────────────────────────────────────────────────
// POST /api/whatsapp/conversations/:contactNumber/read  { fromNumber }
router.post('/conversations/:contactNumber/read', markConversationRead);

// ── Send Reply ────────────────────────────────────────────────────────────────
// POST /api/whatsapp/messages/send  { to, from, body, mediaUrl? }
router.post('/messages/send', sendWhatsAppMessage);

// ── Sync ──────────────────────────────────────────────────────────────────────
// POST /api/whatsapp/sync  { ourNumber }
router.post('/sync', syncWhatsAppLogs);

export default router;