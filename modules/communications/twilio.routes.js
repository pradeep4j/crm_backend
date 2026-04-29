/**
 * twilio.routes.js
 *
 * Mount in your main Express app:
 *   import twilioRoutes from './modules/twilio/twilio.routes.js';
 *   app.use('/api/integrations/twilio', authenticate, twilioRoutes);
 *
 * `authenticate` is your existing JWT/session middleware that populates req.user.
 */

import { Router } from 'express';
import * as controller from './controllers/twilio.controller.js';

const router = Router();

// ── Connection lifecycle ──────────────────────────────────────────────────────
router.get('/status',      controller.getStatus);
router.post('/verify',     controller.verifyCredentials);
router.post('/finalize',   controller.finalizeSetup);
router.post('/disconnect', controller.disconnect);

// ── Data endpoints ────────────────────────────────────────────────────────────
router.get('/calls',             controller.getCallLogs);
router.get('/messages',          controller.getMessageLogs);
router.get('/analytics/summary', controller.getCommsSummary);
router.get('/numbers',           controller.getNumbers);

// ── Outbound actions ──────────────────────────────────────────────────────────
router.post('/call',         controller.initiateCall);
router.post('/message/send', controller.sendMessage);

export default router;
