/**
 * communications.routes.js
 *
 * Mount in your main Express app:
 *   import commsRoutes from './modules/communications/communications.routes.js';
 *   app.use('/api/integrations/justcall', authenticate, commsRoutes);
 *
 * `authenticate` is your existing JWT/session middleware that populates req.user.
 */

import { Router } from 'express';
import * as controller from './communications.controller.js';

const router = Router();

// ── Connection lifecycle ──────────────────────────────────────────────────────
router.get('/status',      controller.getStatus);
router.post('/verify',     controller.verifyCredentials);
router.post('/finalize',   controller.finalizeSetup);
router.post('/disconnect', controller.disconnect);

// ── Data endpoints ────────────────────────────────────────────────────────────
router.get('/calls',               controller.getCallLogs);
router.get('/sms',                 controller.getSmsLogs);
router.get('/analytics/summary',   controller.getCommsSummary);
router.get('/numbers',             controller.getNumbers);
router.get('/agents',              controller.getAgents);

// ── Outbound actions ──────────────────────────────────────────────────────────
router.post('/call',      controller.initiateCall);
router.post('/sms/send',  controller.sendSms);

export default router;
