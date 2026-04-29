import express from 'express';
import { handleCallWebhook, handleSmsWebhook } from './justcall.webhook.controller.js';

const router = express.Router();

// ─── Handshake / URL Verification ────────────────────────────────────────────
//
// When you paste a webhook URL into the JustCall dashboard and hit "Save",
// JustCall sends a GET to that URL to confirm it is reachable.
// If it gets a 404 the dashboard rejects the URL — these handlers fix that.

router.get('/calls', (_req, res) => {
  res.status(200).json({ ok: true, endpoint: 'justcall/calls' });
});

router.get('/sms', (_req, res) => {
  res.status(200).json({ ok: true, endpoint: 'justcall/sms' });
});

// ─── Call & SMS Event Handlers ────────────────────────────────────────────────
//
// rawBody is captured via the express.json() verify callback in server.js.
// Do NOT add a separate rawBodyMiddleware here — express.json() runs globally
// before this router and has already consumed the request stream.

router.post('/calls', handleCallWebhook);
router.post('/sms', handleSmsWebhook);

export default router;