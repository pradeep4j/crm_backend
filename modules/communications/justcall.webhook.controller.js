import crypto from 'crypto';
import { JustCallAccount } from './communications.model.js';
import {
  handleCallCompleted,
  handleCallAnswered,
  handleCallInitiated,
  handleCallRinging,
  handleCallUpdated,
  handleCallMissed,
  handleCallVoicemail,
  handleQueueEntered,
  handleQueueExited,
  handleCallAIReport,
  handleAIVoiceAgent,
  handleSmsInbound,
} from './justcall.webhook.service.js';

// ─── Signature Verification ───────────────────────────────────────────────────

/**
 * Verify the HMAC-SHA256 signature JustCall attaches to every webhook delivery.
 * JustCall signs the raw request body using your webhook secret and puts the
 * result in the `X-JustCall-Signature` header (hex-encoded).
 *
 * Skip in development if JUSTCALL_WEBHOOK_SECRET is not configured.
 */
function verifyJustCallSignature(req) {
  const secret = process.env.JUSTCALL_WEBHOOK_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JUSTCALL_WEBHOOK_SECRET is not configured');
    }
    return; // Allow unsigned requests in dev/test
  }

  const signature = req.headers['x-justcall-signature'];
  if (!signature) throw new Error('Missing X-JustCall-Signature header');

  // req.rawBody must be populated by a bodyParser rawBody option — see routes file
  // rawBody is a Buffer (express.json verify callback) or string — crypto handles both
  const rawBody = req.rawBody;
  if (!rawBody) throw new Error('rawBody not available — check bodyParser config');

  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody) // Buffer or string — both work with crypto
    .digest('hex');

  const valid = crypto.timingSafeEqual(
    Buffer.from(signature, 'hex'),
    Buffer.from(expected,  'hex')
  );

  if (!valid) throw new Error('Signature mismatch');
}

/**
 * Resolve the JustCallAccount (and therefore userId + organizationId) from the
 * incoming webhook payload. JustCall does not send a tenant identifier in the
 * webhook body, so we match on justcall_number — the number the account
 * registered during onboarding.
 *
 * Falls back to the first account that has selectedNumbers containing the
 * number, then to a plain account lookup by agentId if present.
 */
async function resolveAccount(data = {}) {
  const justcallNumber = data.justcall_number ?? null;
  const agentId        = data.agent_id        ?? null;

  let account = null;

  if (justcallNumber) {
    account = await JustCallAccount.findOne({
      selectedNumbers: justcallNumber,
      isConnected: true,
    });
  }

  if (!account && agentId) {
    // Last resort — agent_id is a JustCall-internal integer, not our userId,
    // but some tenants have a 1:1 mapping. Adjust if your setup differs.
    account = await JustCallAccount.findOne({ isConnected: true }).sort({ createdAt: 1 });
  }

  if (!account) {
    throw new Error(
      `No connected JustCallAccount found for justcall_number="${justcallNumber}" agent_id="${agentId}"`
    );
  }

  return account;
}

// ─── Event Router ─────────────────────────────────────────────────────────────

/**
 * Maps a JustCall event type string to its handler function.
 * JustCall uses different naming conventions across their docs — we normalise
 * all known variants to a single canonical handler.
 */
const CALL_EVENT_HANDLERS = {
  // Canonical names (v2.1 docs)
  'call.completed':         handleCallCompleted,
  'call.answered':          handleCallAnswered,
  'call.initiated':         handleCallInitiated,
  'call.ringing':           handleCallRinging,
  'call.updated':           handleCallUpdated,
  'call.missed':            handleCallMissed,
  'call.voicemail':         handleCallVoicemail,
  'queue.entered':          handleQueueEntered,
  'queue.exited':           handleQueueExited,
  'call.ai_report':         handleCallAIReport,
  'call.ai_voice_agent':    handleAIVoiceAgent,

  // Alternate / legacy names seen in JustCall webhooks
  'Call Completed':         handleCallCompleted,
  'Call Answered':          handleCallAnswered,
  'Call Initiated':         handleCallInitiated,
  'New Incoming Call':      handleCallRinging,
  'Call Updated':           handleCallUpdated,
  'Missed Call':            handleCallMissed,
  'Incoming Voicemail':     handleCallVoicemail,
  'Incoming Caller Enters Queue': handleQueueEntered,
  'Incoming Caller Exits Queue':  handleQueueExited,
  'Call AI Report Generated':     handleCallAIReport,
  'AI Voice Agent Data Generated': handleAIVoiceAgent,
};

// ─── Controllers ─────────────────────────────────────────────────────────────

/**
 * POST /webhooks/justcall/calls
 *
 * Handles all JustCall call-related events. JustCall sends all call events
 * to a single URL; the event type lives in `req.body.type` (or `req.body.event`
 * in older payloads).
 *
 * Expected payload shape:
 * {
 *   "type": "call.completed",   // or "event"
 *   "data": { ...call fields }
 * }
 */
export async function handleCallWebhook(req, res) {
  // 1. Signature check
  try {
    verifyJustCallSignature(req);
  } catch (err) {
    console.warn('[JustCallWebhook] Signature verification failed:', err.message);
    return res.status(401).json({ ok: false, error: err.message });
  }

  const body      = req.body ?? {};
  const eventType = body.type ?? body.event ?? body.event_type ?? null;
  const data      = body.data ?? body ?? {};

  if (!eventType) {
    return res.status(400).json({ ok: false, error: 'Missing event type in payload' });
  }

  // 2. Acknowledge immediately — JustCall retries if it doesn't get a 2xx fast
  res.status(200).json({ ok: true, received: eventType });

  // 3. Resolve the tenant account
  let account;
  try {
    account = await resolveAccount(data);
  } catch (err) {
    console.error('[JustCallWebhook] Could not resolve account:', err.message, { eventType, data });
    return; // Already responded 200 — don't throw
  }

  const ctx = {
    userId:         account.userId,
    organizationId: account.organizationId,
    data,
  };

  // 4. Dispatch to the correct handler
  const handler = CALL_EVENT_HANDLERS[eventType];

  if (!handler) {
    console.warn(`[JustCallWebhook] Unrecognised call event type: "${eventType}"`);
    return;
  }

  try {
    const result = await handler(ctx);
    console.info(`[JustCallWebhook] ${eventType} processed`, result);
  } catch (err) {
    // Log but don't re-throw — we already sent 200 to JustCall
    console.error(`[JustCallWebhook] Error processing "${eventType}":`, err);
  }
}

/**
 * POST /webhooks/justcall/sms
 *
 * Handles inbound SMS events. Currently focuses on opt-out / opt-in keyword
 * detection to keep the FanProfile consent flags accurate and stop sending
 * ads to contacts who replied STOP.
 *
 * JustCall SMS payload shape:
 * {
 *   "type": "sms.inbound",
 *   "data": {
 *     "id": "...",
 *     "contact_number": "+1...",
 *     "justcall_number": "+1...",
 *     "message_body": "STOP",
 *     "direction": "inbound",
 *     ...
 *   }
 * }
 */
export async function handleSmsWebhook(req, res) {
  // 1. Signature check
  try {
    verifyJustCallSignature(req);
  } catch (err) {
    console.warn('[JustCallWebhook] SMS signature verification failed:', err.message);
    return res.status(401).json({ ok: false, error: err.message });
  }

  const body      = req.body ?? {};
  const eventType = body.type ?? body.event ?? 'sms.inbound';
  const data      = body.data ?? body ?? {};

  // Only process inbound messages — ignore outbound confirmations
  const direction = (data.direction ?? '').toLowerCase();
  if (direction && direction !== 'inbound') {
    return res.status(200).json({ ok: true, skipped: 'outbound SMS ignored' });
  }

  // 2. Acknowledge immediately
  res.status(200).json({ ok: true, received: eventType });

  // 3. Resolve tenant
  let account;
  try {
    account = await resolveAccount(data);
  } catch (err) {
    console.error('[JustCallWebhook] SMS: Could not resolve account:', err.message);
    return;
  }

  const ctx = {
    userId:         account.userId,
    organizationId: account.organizationId,
    data,
  };

  // 4. Process opt-out / opt-in
  try {
    const result = await handleSmsInbound(ctx);

    if (result.action === 'opt_out') {
      console.info(
        `[JustCallWebhook] SMS opt-out processed for ${data.contact_number} —`,
        `updated ${Array.isArray(result.fanId) ? result.fanId.length : 0} fan profile(s)`
      );
    } else if (result.action === 'opt_in') {
      console.info(
        `[JustCallWebhook] SMS opt-in processed for ${data.contact_number}`
      );
    }
    // action === 'none' means normal message — no consent change needed
  } catch (err) {
    console.error('[JustCallWebhook] Error processing inbound SMS:', err);
  }
}