/**
 * communications.controller.js
 *
 * Thin handlers — validate inputs, call service, respond.
 * No business logic lives here.
 */

import * as commsService from './communications.service.js';

// ─── Helper ───────────────────────────────────────────────────────────────────

function handleError(res, err) {
  const status  = err.status || 500;
  const message = err.message || 'Internal server error';
  console.error(`[Communications] ${message}`, err);
  return res.status(status).json({ error: message });
}

// ─── Connection & Auth ────────────────────────────────────────────────────────

/**
 * GET /api/integrations/justcall/status
 */
export async function getStatus(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'];

    // Optional but recommended: Validate the organizationId exists
    if (!organizationId) {
      return res.status(400).json({ error: 'x-organization-id header is required' });
    }

    // Pass both userId and organizationId to the service
    const result = await commsService.getStatus(req.user._id, organizationId);
    
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

/**
 * POST /api/integrations/justcall/verify
 * Body: { apiKey, apiSecret }
 */
export async function verifyCredentials(req, res) {
  try {
    const { apiKey, apiSecret } = req.body;

    if (!apiKey || typeof apiKey !== 'string') {
      return res.status(400).json({ error: 'apiKey is required.' });
    }
    if (!apiSecret || typeof apiSecret !== 'string') {
      return res.status(400).json({ error: 'apiSecret is required.' });
    }

    const result = await commsService.verifyCredentials(req.user._id, { apiKey, apiSecret });
    return res.json(result); // { numbers: [...] }
  } catch (err) {
    return handleError(res, err);
  }
}

/**
 * POST /api/integrations/justcall/finalize
 * Body: { selectedNumbers: string[] }
 */
export async function finalizeSetup(req, res) {
  try {
    const { selectedNumbers } = req.body;

    if (!Array.isArray(selectedNumbers) || selectedNumbers.length === 0) {
      return res.status(400).json({ error: 'selectedNumbers must be a non-empty array.' });
    }

    // Forwarded from the RTK baseQuery header on every request
    const organizationId = req.headers['x-organization-id'];
    if (!organizationId) {
      return res.status(400).json({ error: 'x-organization-id header is required.' });
    }

    const result = await commsService.finalizeSetup(req.user._id, { selectedNumbers, organizationId });
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

/**
 * POST /api/integrations/justcall/disconnect
 */
export async function disconnect(req, res) {
  try {
    const result = await commsService.disconnect(req.user._id);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

// ─── Call Logs ────────────────────────────────────────────────────────────────

/**
 * GET /api/integrations/justcall/calls
 */
export async function getCallLogs(req, res) {
  try {
    const {
      page, per_page,
      search,
      from_datetime, to_datetime,
      call_type, direction,
      justcall_number, contact_number,
      agent_id, is_contacted,
      duration_from, duration_to,
    } = req.query;

    const result = await commsService.getCallLogs(req.user._id, {
      page, per_page,
      search,
      from_datetime, to_datetime,
      call_type, direction,
      justcall_number, contact_number,
      agent_id, is_contacted,
      duration_from, duration_to,
    });

    return res.json(result); // { data, total, page, per_page }
  } catch (err) {
    return handleError(res, err);
  }
}

// ─── SMS Logs ─────────────────────────────────────────────────────────────────

/**
 * GET /api/integrations/justcall/sms
 */
export async function getSmsLogs(req, res) {
  try {
    const {
      page, per_page,
      search,
      from_datetime, to_datetime,
      direction,
      justcall_number, contact_number,
      agent_id, is_contacted,
      type,
    } = req.query;

    const result = await commsService.getSmsLogs(req.user._id, {
      page, per_page,
      search,
      from_datetime, to_datetime,
      direction,
      justcall_number, contact_number,
      agent_id, is_contacted,
      type,
    });

    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

// ─── Analytics ────────────────────────────────────────────────────────────────

/**
 * GET /api/integrations/justcall/analytics/summary
 * Query: from_datetime, to_datetime
 */
export async function getCommsSummary(req, res) {
  try {
    const { from_datetime, to_datetime } = req.query;
    const result = await commsService.getCommsSummary(req.user._id, {
      from_datetime,
      to_datetime,
    });
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

// ─── Numbers & Agents ─────────────────────────────────────────────────────────

/**
 * GET /api/integrations/justcall/numbers
 */
export async function getNumbers(req, res) {
  try {
    const result = await commsService.getNumbers(req.user._id);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

/**
 * GET /api/integrations/justcall/agents
 */
export async function getAgents(req, res) {
  try {
    const result = await commsService.getAgents(req.user._id);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}


// ─── Outbound Actions ─────────────────────────────────────────────────────────
 
/**
 * POST /api/integrations/justcall/call
 * Body: { to: string, from: string, agent_id?: number }
 *   to   — Contact's phone number to dial (E.164)
 *   from — JustCall number to call from (E.164)
 */
export async function initiateCall(req, res) {
  try {
    const { to, agent_id } = req.body;
    let { from } = req.body;

    if (from) {
      from = `+${from.trim().replace(/^\+/, '')}`; // Removes existing + if present, then adds one
    }
 
    if (!to || typeof to !== 'string') {
      return res.status(400).json({ error: "'to' is required and must be a string." });
    }
    if (!from || typeof from !== 'string') {
      return res.status(400).json({ error: "'from' is required and must be a string." });
    }
    // Strict E.164 validation — service does it too but fail fast here
    if (!/^\+[1-9]\d{7,14}$/.test(to.trim())) {
      return res.status(400).json({ error: "'to' must be a valid E.164 number (e.g. +15550001234)." });
    }
    if (!/^\+[1-9]\d{7,14}$/.test(from.trim())) {
      return res.status(400).json({ error: "'from' must be a valid E.164 number (e.g. +15550001234)." });
    }
 
    const result = await commsService.initiateCall(req.user._id, {
      to:       to.trim(),
      from:     from.trim(),
      agent_id: agent_id != null ? Number(agent_id) : undefined,
    });
 
    return res.json(result); // { call_sid, status, message }
  } catch (err) {
    return handleError(res, err);
  }
}
 
/**
 * POST /api/integrations/justcall/sms/send
 * Body: { to: string, from: string, message: string, media_url?: string }
 *   to        — Recipient's phone number (E.164)
 *   from      — JustCall number to send from (E.164)
 *   message   — SMS body text (max 1600 chars)
 *   media_url — (optional) Public media URL for MMS
 */
export async function sendSms(req, res) {
  try {
    const { to, message, media_url } = req.body;
    let { from } = req.body;

    if (from) {
      from = `+${from.trim().replace(/^\+/, '')}`; // Removes existing + if present, then adds one
    }

    console.log("from :", from);
 
    if (!to || typeof to !== 'string') {
      return res.status(400).json({ error: "'to' is required and must be a string." });
    }
    if (!from || typeof from !== 'string') {
      return res.status(400).json({ error: "'from' is required and must be a string." });
    }
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: "'message' is required and cannot be empty." });
    }
    if (!/^\+[1-9]\d{7,14}$/.test(to.trim())) {
      return res.status(400).json({ error: "'to' must be a valid E.164 number (e.g. +15550001234)." });
    }
    if (!/^\+[1-9]\d{7,14}$/.test(from.trim())) {
      return res.status(400).json({ error: "'from' must be a valid E.164 number (e.g. +15550001234)." });
    }
    if (message.trim().length > 1600) {
      return res.status(400).json({ error: "'message' exceeds the 1600-character limit." });
    }
    if (media_url != null && typeof media_url !== 'string') {
      return res.status(400).json({ error: "'media_url' must be a string if provided." });
    }
 
    const result = await commsService.sendSms(req.user._id, {
      to:        to.trim(),
      from:      from.trim(),
      message:   message.trim(),
      media_url: media_url?.trim() || undefined,
    });
 
    return res.status(200).json(result); // { message_sid, status, message }
  } catch (err) {
    return handleError(res, err);
  }
}