/**
 * master_comms.controller.js
 *
 * Thin handlers for the unified /api/comms/master/* endpoints.
 * Validates query params, delegates to master_comms.service.js, responds.
 *
 * All three handlers read from MasterCall / MasterSms.
 * Provider-specific auth/status/outbound actions stay in the respective
 * communications.controller.js and twilio.controller.js files.
 */

import * as masterService from '../services/masterComms.service.js';

// ─── Helper ───────────────────────────────────────────────────────────────────

function handleError(res, err) {
  const status  = err.status || 500;
  const message = err.message || 'Internal server error';
  console.error('[MasterComms]', message, err);
  return res.status(status).json({ error: message });
}

/**
 * Coerce a query-string value to a positive integer.
 * Returns the fallback when the value is missing or non-numeric.
 */
function toInt(val, fallback) {
  const n = parseInt(val, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

// ─── GET /api/comms/master/calls ──────────────────────────────────────────────

/**
 * Returns paginated MasterCall records for the authenticated user's organization.
 *
 * Query params (all optional):
 *   provider       {string}  'justcall' | 'twilio'
 *   search         {string}  matches contactNumber, fromNumber, toNumber,
 *                            fanProfile name, agentName
 *   from_datetime  {string}  ISO date/datetime — lower bound on startTime
 *   to_datetime    {string}  ISO date/datetime — upper bound on startTime
 *   direction      {string}  'inbound' | 'outbound'
 *   status         {string}  'completed' | 'missed' | 'failed' | 'busy' | 'no_answer'
 *   agent_id       {string}  provider agent ID string
 *   duration_from  {number}  min call duration in seconds
 *   duration_to    {number}  max call duration in seconds
 *   page           {number}  default 1
 *   per_page       {number}  default 25, max 100
 *
 * Response: { data: MasterCall[], total: number, page: number, per_page: number }
 */
export async function getMasterCalls(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'];
    if (!organizationId) {
      return res.status(400).json({ error: 'x-organization-id header is required.' });
    }

    const {
      provider,
      search,
      from_datetime,
      to_datetime,
      direction,
      status,
      agent_id,
      duration_from,
      duration_to,
    } = req.query;

    // Validate enums
    const VALID_PROVIDERS  = ['justcall', 'twilio'];
    const VALID_DIRECTIONS = ['inbound', 'outbound'];
    const VALID_STATUSES   = ['completed', 'missed', 'failed', 'busy', 'no_answer'];

    if (provider  && !VALID_PROVIDERS.includes(provider)) {
      return res.status(400).json({ error: `provider must be one of: ${VALID_PROVIDERS.join(', ')}` });
    }
    if (direction && !VALID_DIRECTIONS.includes(direction)) {
      return res.status(400).json({ error: `direction must be one of: ${VALID_DIRECTIONS.join(', ')}` });
    }
    if (status    && !VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(', ')}` });
    }

    const page     = toInt(req.query.page,     1);
    const per_page = Math.min(toInt(req.query.per_page, 25), 100); // hard cap at 100

    const result = await masterService.getMasterCalls(req.user._id, organizationId, {
      provider,
      search,
      from_datetime,
      to_datetime,
      direction,
      status,
      agent_id,
      duration_from: duration_from != null ? Number(duration_from) : undefined,
      duration_to:   duration_to   != null ? Number(duration_to)   : undefined,
      page,
      per_page,
    });

    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

// ─── GET /api/comms/master/sms ────────────────────────────────────────────────

/**
 * Returns paginated MasterSms records for the authenticated user's organization.
 *
 * Query params (all optional):
 *   provider         {string}  'justcall' | 'twilio'
 *   search           {string}  matches contactNumber, fromNumber, toNumber,
 *                              fanProfile name, agentName, messageBody
 *   from_datetime    {string}  ISO date/datetime — lower bound on sentAt
 *   to_datetime      {string}  ISO date/datetime — upper bound on sentAt
 *   direction        {string}  'inbound' | 'outbound'
 *   delivery_status  {string}  'pending' | 'sent' | 'delivered' | 'failed' | 'read' | 'bounced'
 *   message_type     {string}  'sms' | 'mms'
 *   agent_id         {string}  provider agent ID string
 *   page             {number}  default 1
 *   per_page         {number}  default 25, max 100
 *
 * Response: { data: MasterSms[], total: number, page: number, per_page: number }
 */
export async function getMasterSms(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'];
    if (!organizationId) {
      return res.status(400).json({ error: 'x-organization-id header is required.' });
    }

    const {
      provider,
      search,
      from_datetime,
      to_datetime,
      direction,
      delivery_status,
      message_type,
      agent_id,
    } = req.query;

    const VALID_PROVIDERS        = ['justcall', 'twilio'];
    const VALID_DIRECTIONS       = ['inbound', 'outbound'];
    const VALID_DELIVERY_STATUSES = ['pending', 'sent', 'delivered', 'failed', 'read', 'bounced'];
    const VALID_MESSAGE_TYPES    = ['sms', 'mms'];

    if (provider         && !VALID_PROVIDERS.includes(provider)) {
      return res.status(400).json({ error: `provider must be one of: ${VALID_PROVIDERS.join(', ')}` });
    }
    if (direction        && !VALID_DIRECTIONS.includes(direction)) {
      return res.status(400).json({ error: `direction must be one of: ${VALID_DIRECTIONS.join(', ')}` });
    }
    if (delivery_status  && !VALID_DELIVERY_STATUSES.includes(delivery_status)) {
      return res.status(400).json({ error: `delivery_status must be one of: ${VALID_DELIVERY_STATUSES.join(', ')}` });
    }
    if (message_type     && !VALID_MESSAGE_TYPES.includes(message_type)) {
      return res.status(400).json({ error: `message_type must be one of: ${VALID_MESSAGE_TYPES.join(', ')}` });
    }

    const page     = toInt(req.query.page,     1);
    const per_page = Math.min(toInt(req.query.per_page, 25), 100);

    const result = await masterService.getMasterSms(req.user._id, organizationId, {
      provider,
      search,
      from_datetime,
      to_datetime,
      direction,
      delivery_status,
      message_type,
      agent_id,
      page,
      per_page,
    });

    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}

// ─── GET /api/comms/master/summary ───────────────────────────────────────────

/**
 * Returns aggregated analytics across MasterCall and MasterSms.
 * All numbers respect the same provider / date-range filters as above.
 *
 * Query params (all optional):
 *   provider       {string}  'justcall' | 'twilio'  (omit = both)
 *   from_datetime  {string}  ISO date/datetime
 *   to_datetime    {string}  ISO date/datetime
 *
 * Response:
 * {
 *   totalCalls:     number,
 *   missed:         number,
 *   inbound:        number,
 *   outbound:       number,
 *   smsSent:        number,
 *   smsReceived:    number,
 *   uniqueContacts: number,
 *   callsByHour:    number[24],
 *   callsByCountry: Record<string, number>,
 *   byProvider: {
 *     justcall: { totalCalls, missed, smsSent, smsReceived },
 *     twilio:   { totalCalls, missed, smsSent, smsReceived },
 *   }
 * }
 */
export async function getMasterSummary(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'];
    if (!organizationId) {
      return res.status(400).json({ error: 'x-organization-id header is required.' });
    }

    const { provider, from_datetime, to_datetime } = req.query;

    const VALID_PROVIDERS = ['justcall', 'twilio'];
    if (provider && !VALID_PROVIDERS.includes(provider)) {
      return res.status(400).json({ error: `provider must be one of: ${VALID_PROVIDERS.join(', ')}` });
    }

    const result = await masterService.getMasterSummary(req.user._id, organizationId, {
      provider,
      from_datetime,
      to_datetime,
    });

    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
}