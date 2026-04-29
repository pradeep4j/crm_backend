/**
 * twilio.controller.js
 *
 * Thin handlers — validate inputs, call service, respond.
 * No business logic lives here.
 */

import * as twilioService from '../services/twilio.service.js';

// ─── Helper ───────────────────────────────────────────────────────────────────

function handleError(res, err) {
  const status  = err.status || 500;
  const message = err.message || 'Internal server error';
  console.error(`[Twilio] ${message}`, err);
  return res.status(status).json({ error: message });
}

// ─── Connection & Auth ────────────────────────────────────────────────────────

/**
 * GET /api/integrations/twilio/status
 */
export async function getStatus(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'];
    if (!organizationId) {
      return res.status(400).json({ error: 'x-organization-id header is required.' });
    }

    const result = await twilioService.getStatus(req.user._id, organizationId);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

/**
 * POST /api/integrations/twilio/verify
 * Body: { accountSid, authToken, apiKey?, apiSecret? }
 */
export async function verifyCredentials(req, res) {
  try {
    const { accountSid, authToken, apiKey, apiSecret } = req.body;

    if (!accountSid || typeof accountSid !== 'string') {
      return res.status(400).json({ error: 'accountSid is required.' });
    }
    if (!authToken || typeof authToken !== 'string') {
      return res.status(400).json({ error: 'authToken is required.' });
    }

    const result = await twilioService.verifyCredentials(req.user._id, {
      accountSid, authToken, apiKey, apiSecret,
    });
    return res.json(result); // { numbers: [...] }
  } catch (err) {
    return handleError(res, err);
  }
}

/**
 * POST /api/integrations/twilio/finalize
 * Body: { selectedNumbers: string[] }
 */
export async function finalizeSetup(req, res) {
  try {
    const { selectedNumbers } = req.body;

    if (!Array.isArray(selectedNumbers) || selectedNumbers.length === 0) {
      return res.status(400).json({ error: 'selectedNumbers must be a non-empty array.' });
    }

    const organizationId = req.headers['x-organization-id'];
    if (!organizationId) {
      return res.status(400).json({ error: 'x-organization-id header is required.' });
    }

    const result = await twilioService.finalizeSetup(req.user._id, { selectedNumbers, organizationId });
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

/**
 * POST /api/integrations/twilio/disconnect
 */
export async function disconnect(req, res) {
  try {
    const result = await twilioService.disconnect(req.user._id);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

// ─── Call Logs ────────────────────────────────────────────────────────────────

/**
 * GET /api/integrations/twilio/calls
 */
export async function getCallLogs(req, res) {
  try {
    const {
      page, per_page,
      search,
      from_datetime, to_datetime,
      status, direction,
      twilio_number, contact_number,
      duration_from, duration_to,
    } = req.query;

    const result = await twilioService.getCallLogs(req.user._id, {
      page, per_page,
      search,
      from_datetime, to_datetime,
      status, direction,
      twilio_number, contact_number,
      duration_from, duration_to,
    });

    return res.json(result); // { data, total, page, per_page }
  } catch (err) {
    return handleError(res, err);
  }
}

// ─── Message Logs ─────────────────────────────────────────────────────────────

/**
 * GET /api/integrations/twilio/messages
 */
export async function getMessageLogs(req, res) {
  try {
    const {
      page, per_page,
      search,
      from_datetime, to_datetime,
      direction,
      twilio_number, contact_number,
      status,
    } = req.query;

    const result = await twilioService.getMessageLogs(req.user._id, {
      page, per_page,
      search,
      from_datetime, to_datetime,
      direction,
      twilio_number, contact_number,
      status,
    });

    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

// ─── Analytics ────────────────────────────────────────────────────────────────

/**
 * GET /api/integrations/twilio/analytics/summary
 * Query: from_datetime, to_datetime
 */
export async function getCommsSummary(req, res) {
  try {
    const { from_datetime, to_datetime } = req.query;
    const result = await twilioService.getCommsSummary(req.user._id, {
      from_datetime,
      to_datetime,
    });
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

// ─── Numbers ──────────────────────────────────────────────────────────────────

/**
 * GET /api/integrations/twilio/numbers
 */
export async function getNumbers(req, res) {
  try {
    const result = await twilioService.getNumbers(req.user._id);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

// ─── Outbound Actions ─────────────────────────────────────────────────────────

/**
 * POST /api/integrations/twilio/call
 * Body: { to: string, from: string, twiml_url?: string }
 */
export async function initiateCall(req, res) {
  try {
    const { to, twiml_url } = req.body;
    let { from } = req.body;

    if (from) {
      from = `+${from.trim().replace(/^\+/, '')}`;
    }

    if (!to || typeof to !== 'string') {
      return res.status(400).json({ error: "'to' is required and must be a string." });
    }
    if (!from || typeof from !== 'string') {
      return res.status(400).json({ error: "'from' is required and must be a string." });
    }
    if (!/^\+[1-9]\d{7,14}$/.test(to.trim())) {
      return res.status(400).json({ error: "'to' must be a valid E.164 number (e.g. +15550001234)." });
    }
    if (!/^\+[1-9]\d{7,14}$/.test(from.trim())) {
      return res.status(400).json({ error: "'from' must be a valid E.164 number (e.g. +15550001234)." });
    }

    const result = await twilioService.initiateCall(req.user._id, {
      to:        to.trim(),
      from:      from.trim(),
      twiml_url: twiml_url || undefined,
    });

    return res.json(result); // { callSid, status, message }
  } catch (err) {
    return handleError(res, err);
  }
}

/**
 * POST /api/integrations/twilio/message/send
 * Body: { to: string, from: string, body: string, mediaUrl?: string }
 */
export async function sendMessage(req, res) {
  try {
    const { to, body, mediaUrl } = req.body;
    let { from } = req.body;

    if (from) {
      from = `+${from.trim().replace(/^\+/, '')}`;
    }

    if (!to || typeof to !== 'string') {
      return res.status(400).json({ error: "'to' is required and must be a string." });
    }
    if (!from || typeof from !== 'string') {
      return res.status(400).json({ error: "'from' is required and must be a string." });
    }
    if (!body || typeof body !== 'string' || !body.trim()) {
      return res.status(400).json({ error: "'body' is required and cannot be empty." });
    }
    if (!/^\+[1-9]\d{7,14}$/.test(to.trim())) {
      return res.status(400).json({ error: "'to' must be a valid E.164 number (e.g. +15550001234)." });
    }
    if (!/^\+[1-9]\d{7,14}$/.test(from.trim())) {
      return res.status(400).json({ error: "'from' must be a valid E.164 number (e.g. +15550001234)." });
    }
    if (body.trim().length > 1600) {
      return res.status(400).json({ error: "'body' exceeds the 1600-character limit." });
    }
    if (mediaUrl != null && typeof mediaUrl !== 'string') {
      return res.status(400).json({ error: "'mediaUrl' must be a string if provided." });
    }

    const result = await twilioService.sendMessage(req.user._id, {
      to:       to.trim(),
      from:     from.trim(),
      body:     body.trim(),
      mediaUrl: mediaUrl?.trim() || undefined,
    });

    return res.status(200).json(result); // { messageSid, status, message }
  } catch (err) {
    return handleError(res, err);
  }
}
