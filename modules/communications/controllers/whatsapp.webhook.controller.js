/**
 * whatsapp.webhook.controller.js
 *
 * Handles inbound HTTP POSTs from Twilio for WhatsApp events.
 *
 * Two distinct event types arrive at this endpoint:
 *   1. Inbound message  — a customer sent us a WhatsApp message.
 *   2. Status callback  — Twilio is reporting a delivery update on an
 *                         outbound message we previously sent (queued →
 *                         sent → delivered → read, or failed/undelivered).
 *
 * Twilio distinguishes these by the presence of `Body` / `NumMedia`
 * (inbound) vs. `MessageStatus` (status callback).  Both can arrive at
 * the same webhook URL; this controller routes them internally.
 *
 * Webhook URL to register in Twilio console (or via API):
 *   POST /api/webhooks/whatsapp
 *
 * Security: every inbound request is validated against Twilio's
 * X-Twilio-Signature header before any processing occurs.
 *
 * Architecture notes:
 *  - Mirrors the field conventions in whatsapp.controller.js / WhatsAppMessage model.
 *  - Uses the same `stripWaPrefix` + `buildTwilioClient` helpers.
 *  - Emits Socket.io events when `req.app.get('io')` is available.
 *  - Returns a 200 with an empty TwiML body for every valid request so
 *    Twilio does not retry unnecessarily.
 */

import twilio from 'twilio';
import { TwilioAccount } from '../models/twilio.model.js';
import { WhatsAppMessage } from '../models/whatsapp.model.js';
import { decrypt } from '../services/twilio.service.js';
import crypto from 'crypto';
import { FanProfile } from '../../../models/fanProfile.js';
// ─── Constants ────────────────────────────────────────────────────────────────

/** Delivery statuses that originate from Twilio status callbacks (not inbound msgs). */
const STATUS_CALLBACK_STATUSES = new Set([
  'queued', 'sending', 'sent', 'delivered', 'read',
  'undelivered', 'failed', 'canceled',
]);

/** TwiML acknowledgement — Twilio expects a 200 + valid XML body. */
const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Strips the "whatsapp:" URI prefix Twilio includes on WhatsApp numbers.
 * Matches the identical helper in whatsapp.controller.js.
 */
const stripWaPrefix = (str = '') => str.replace(/^whatsapp:/i, '').trim();

/**
 * Sends an empty TwiML 200 response.  Always call this on the happy path so
 * Twilio does not retry the webhook.
 */
function ackTwilio(res) {
  return res
    .status(200)
    .set('Content-Type', 'text/xml')
    .send(EMPTY_TWIML);
}

/**
 * Validates the X-Twilio-Signature header using the Twilio helper library.
 *
 * @param {string}  authToken   - Decrypted Auth Token for the account.
 * @param {object}  req         - Express request object.
 * @returns {boolean}
 */
function isTwilioSignatureValid(authToken, req) {
  const signature = req.headers['x-twilio-signature'] || '';
  const webhookUrl = process.env.TWILIO_WEBHOOK_URL;
  // console.log(webhookUrl);
  // Twilio's algorithm: HMAC-SHA1 of (url + sorted params), base64
  const params = typeof req.rawBody === 'string'
    ? Object.fromEntries(new URLSearchParams(req.rawBody))
    : req.body;

  const sortedKeys = Object.keys(params).sort();
  const paramString = sortedKeys.map(k => `${k}${params[k]}`).join('');
  const toSign = webhookUrl + paramString;

  const expected = crypto
    .createHmac('sha1', authToken)
    .update(toSign)
    .digest('base64');

  console.log("Expected signature:", expected);
  console.log("Received signature:", signature);
  console.log("URL used:", webhookUrl);

  return twilio.validateRequest(authToken, signature, webhookUrl, params);
}

// function isTwilioSignatureValid(authToken, req) {
//   const signature = req.headers['x-twilio-signature'] || '';
//   // const webhookUrl = `${req.protocol}://${req.get('host')}${req.originalUrl}`;

//   const webhookUrl = process.env.TWILIO_WEBHOOK_URL
//     || `${req.protocol}://${req.get('host')}${req.originalUrl}`;

//   console.log("Signature:", signature);
//   console.log("Webhook URL:", webhookUrl);
//   // console.log("Raw Body:", req.rawBody);

//   // Pass the RAW body string, not the parsed object
//   return twilio.validateRequest(authToken, signature, webhookUrl, req.rawBody);
// }

// function isTwilioSignatureValid(authToken, req) {
//   const signature = req.headers['x-twilio-signature'] || '';
//   const webhookUrl = process.env.TWILIO_WEBHOOK_URL;

//   console.log('\n========== TWILIO SIG VALIDATION ==========');

//   // ── 1. Inputs ────────────────────────────────────────────────────────
//   console.log('\n[1] RAW INPUTS');
//   console.log('  authToken length     :', authToken?.length);
//   console.log('  authToken (last 4)   :', authToken?.slice(-4));
//   console.log('  webhookUrl           :', JSON.stringify(webhookUrl));   // JSON.stringify reveals trailing spaces/newlines
//   console.log('  received signature   :', signature);
//   console.log('  Content-Type header  :', req.headers['content-type']);

//   // ── 2. Body source ───────────────────────────────────────────────────
//   console.log('\n[2] BODY SOURCE');
//   const usingRawBody = typeof req.rawBody === 'string';
//   console.log('  req.rawBody present  :', usingRawBody);
//   if (usingRawBody) {
//     console.log('  req.rawBody value    :', req.rawBody);
//   }
//   console.log('  req.body value       :', JSON.stringify(req.body));

//   // ── 3. Params after parsing ──────────────────────────────────────────
//   console.log('\n[3] PARAMS');
//   const params = usingRawBody
//     ? Object.fromEntries(new URLSearchParams(req.rawBody))
//     : req.body;

//   const paramKeys = Object.keys(params);
//   console.log('  param count          :', paramKeys.length);
//   console.log('  param keys           :', paramKeys);
//   console.log('  params (full)        :', JSON.stringify(params, null, 2));

//   // ── 4. Sorted keys & param string ────────────────────────────────────
//   console.log('\n[4] PARAM STRING CONSTRUCTION');
//   const sortedKeys = paramKeys.sort();
//   console.log('  sorted keys          :', sortedKeys);
//   const paramString = sortedKeys.map(k => {
//     const v = params[k];
//     console.log(`    "${k}" => "${v}"`);
//     return `${k}${v}`;
//   }).join('');
//   console.log('  paramString          :', JSON.stringify(paramString));   // reveals hidden chars

//   // ── 5. String to sign ────────────────────────────────────────────────
//   console.log('\n[5] STRING TO SIGN');
//   // const toSign = webhookUrl + paramString;
//   const toSign = webhookUrl + (req.rawBody || '');
//   console.log('  toSign               :', JSON.stringify(toSign));        // full string, hidden chars visible
//   console.log('  toSign length        :', toSign.length);

//   // ── 6. Manual HMAC (mirrors what Twilio does) ────────────────────────
//   console.log('\n[6] MANUAL HMAC-SHA1');
//   const manualExpected = crypto
//     .createHmac('sha1', authToken)
//     .update(toSign, 'utf8')
//     .digest('base64');
//   console.log('  manual expected      :', manualExpected);
//   console.log('  received signature   :', signature);
//   console.log('  manual match         :', manualExpected === signature);

//   // ── 7. twilio.validateRequest ────────────────────────────────────────
//   console.log('\n[7] twilio.validateRequest()');
//   const twilioResult = twilio.validateRequestWithBody(authToken, signature, webhookUrl, req.rawBody);
//   console.log('  result               :', twilioResult);

//   // ── 8. Diagnosis ─────────────────────────────────────────────────────
//   console.log('\n[8] DIAGNOSIS');
//   if (manualExpected === signature && !twilioResult) {
//     console.log('  ⚠ Manual HMAC matches but twilio.validateRequest failed.');
//     console.log('    → params object passed to validateRequest may differ from what you signed.');
//   } else if (manualExpected !== signature && twilioResult) {
//     console.log('  ⚠ Manual HMAC mismatches but twilio.validateRequest passed.');
//     console.log('    → twilio SDK may be using a different URL or param set internally.');
//   } else if (!manualExpected !== signature && !twilioResult) {
//     console.log('  ✗ Both methods failed. Likely causes:');
//     console.log('    → Wrong webhookUrl (check exact URL Twilio called, including protocol/trailing slash)');
//     console.log('    → Wrong authToken (check it belongs to the sub-account, not the master account)');
//     console.log('    → Params mutated before this point (body-parser ran twice, middleware reordered body)');
//   } else {
//     console.log('  ✓ Signature valid.');
//   }

//   console.log('===========================================\n');

//   return twilioResult;
// }
/**
 * Looks up the TwilioAccount document whose selectedNumbers include the
 * given `ourNumber` (E.164, without the whatsapp: prefix).
 *
 * We query by number rather than by user/org because the webhook carries
 * no auth header — the receiving number is our only correlation key.
 *
 * @param {string} ourNumber  - E.164 number, e.g. "+14155552671"
 * @returns {object|null}     - Lean TwilioAccount document or null.
 */
async function findAccountByNumber(ourNumber) {
  return TwilioAccount.findOne({
    isConnected: true,
    selectedNumbers: ourNumber,
  }).lean();
}

/**
 * Emits a Socket.io event when the `io` instance is registered on the app.
 * Silently skips if Socket.io is not configured.
 *
 * @param {object} req        - Express request (carries `app`).
 * @param {string} event      - Event name.
 * @param {object} payload    - Data to broadcast.
 * @param {string} [room]     - Optional room to emit to (defaults to global broadcast).
 */
function emitSocketEvent(req, event, payload, room) {
  try {
    const io = req.app.get('io');
    if (!io) return;

    if (room) {
      io.to(room).emit(event, payload);
    } else {
      io.emit(event, payload);
    }
  } catch (socketErr) {
    // Socket errors must never crash the webhook handler.
    console.error('[WhatsApp Webhook] Socket emit error:', socketErr.message);
  }
}

// ─── Sub-handlers ─────────────────────────────────────────────────────────────

function normalizeInboundText(text = '') {
  return String(text).trim().toLowerCase();
}

function getWhatsappConsentAction(reqBody) {
  const optOutType = String(reqBody.OptOutType || '').trim().toUpperCase();
  const text = normalizeInboundText(reqBody.Body);

  const optOutKeywords = new Set([
    'stop',
    'unsubscribe',
    'end',
    'quit',
    'stopall',
    'revoke',
    'optout',
    'cancel'
  ]);

  const optInKeywords = new Set([
    'start',
    'unstop',
    'yes',
    'subscribe'
  ]);

  // Prefer Twilio Advanced Opt-Out signal if available
  if (optOutType === 'STOP') return 'opt_out';
  if (optOutType === 'START') return 'opt_in';

  // Fallback to body text
  if (optOutKeywords.has(text)) return 'opt_out';
  if (optInKeywords.has(text)) return 'opt_in';

  return 'none';
}

/**
 * Processes an inbound WhatsApp message from a customer.
 *
 * Twilio POST body contains (among others):
 *   MessageSid, From (whatsapp:+...), To (whatsapp:+...), Body,
 *   NumMedia, MediaUrl0..N, MediaContentType0..N, ProfileName
 *
 * Steps:
 *   1. Normalise numbers.
 *   2. Upsert WhatsAppMessage (idempotent via providerSid).
 *   3. Emit Socket.io `whatsapp:new_message` event.
 */
// async function handleInboundMessage(req, account, res) {
//   const {
//     MessageSid,
//     From,
//     To,
//     Body        = '',
//     NumMedia    = '0',
//     ProfileName = '',
//   } = req.body;

//   const contactNumber = stripWaPrefix(From);   // customer's number
//   const ourNumber     = stripWaPrefix(To);     // our Twilio WhatsApp number

//   // ── Collect media URLs ───────────────────────────────────────────────────
//   const mediaCount = parseInt(NumMedia, 10) || 0;
//   const mediaUrls  = [];
//   for (let i = 0; i < mediaCount; i++) {
//     const url = req.body[`MediaUrl${i}`];
//     if (url) mediaUrls.push(url);
//   }

//   // ── Upsert log record ────────────────────────────────────────────────────
//   const upsertedMessage = await WhatsAppMessage.findOneAndUpdate(
//     {
//       organizationId: account.organizationId,
//       providerSid:    MessageSid,
//     },
//     {
//       $setOnInsert: {
//         // Only set these fields on first insert; a duplicate webhook should
//         // not overwrite content that may have been annotated by the app.
//         organizationId: account.organizationId,
//         provider:       'twilio',
//         providerSid:    MessageSid,
//         fromNumber:     contactNumber,
//         toNumber:       ourNumber,
//         ourNumber,
//         contactNumber,
//         direction:      'inbound',
//         body:           Body,
//         mediaUrls,
//         displayName:    ProfileName || contactNumber,
//         sentAt:         new Date(),
//         status:         'received',
//         raw:            req.body,   // store full payload for debugging
//       },
//     },
//     { upsert: true, new: true }
//   );

//   // ── Real-time push ───────────────────────────────────────────────────────
//   // Emit to a room named after the org so only relevant clients receive it.
//   emitSocketEvent(
//     req,
//     'whatsapp:new_message',
//     {
//       message:        upsertedMessage.toObject(),
//       organizationId: account.organizationId,
//     },
//     `org:${account.organizationId}`,
//   );

//   console.info(
//     `[WhatsApp Webhook] Inbound message ${MessageSid} from ${contactNumber} → ${ourNumber}`,
//   );

//   return ackTwilio(res);
// }

async function handleInboundMessage(req, account, res) {
  const {
    MessageSid,
    From,
    To,
    Body = '',
    NumMedia = '0',
    ProfileName = '',
  } = req.body;

  const contactNumber = stripWaPrefix(From);   // customer's number
  const ourNumber = stripWaPrefix(To);     // our Twilio WhatsApp number

  // ── Collect media URLs ───────────────────────────────────────────────────
  const mediaCount = parseInt(NumMedia, 10) || 0;
  const mediaUrls = [];

  for (let i = 0; i < mediaCount; i++) {
    const url = req.body[`MediaUrl${i}`];
    if (url) mediaUrls.push(url);
  }

  // ── Upsert log record ────────────────────────────────────────────────────
  const upsertedMessage = await WhatsAppMessage.findOneAndUpdate(
    {
      organizationId: account.organizationId,
      providerSid: MessageSid,
    },
    {
      $setOnInsert: {
        organizationId: account.organizationId,
        provider: 'twilio',
        providerSid: MessageSid,
        fromNumber: contactNumber,
        toNumber: ourNumber,
        ourNumber,
        contactNumber,
        direction: 'inbound',
        body: Body,
        mediaUrls,
        displayName: ProfileName || contactNumber,
        sentAt: new Date(),
        status: 'received',
        raw: req.body,
      },
    },
    { upsert: true, new: true }
  );

  // ── WhatsApp STOP opt-out handling ────────────────────────────────────────
  const inboundText = Body.trim().toLowerCase();
  const consentAction = getWhatsappConsentAction(req.body);

  if (consentAction === 'opt_out' || consentAction === 'opt_in') {
    const phoneCandidates = [
      contactNumber,
      contactNumber.startsWith('+') ? contactNumber.slice(1) : `+${contactNumber}`,
    ];

    const whatsappOptIn = consentAction === 'opt_in';

    try {
      const consentResult = await FanProfile.updateMany(
        {
          organizationId: account.organizationId,
          deletedAt: null,
          $or: [
            { phone: { $in: phoneCandidates } },
            { phones: { $in: phoneCandidates } },
          ],
        },
        {
          $set: {
            'consent.whatsappOptIn': whatsappOptIn,
            'consent.consentedAt': whatsappOptIn ? new Date() : undefined,
          },
        }
      );

      console.info(
        `[WhatsApp Webhook] ${consentAction} from ${contactNumber}. Updated ${consentResult.modifiedCount} fan profile(s).`
      );
    } catch (consentError) {
      console.error(
        `[WhatsApp Webhook] Failed to update WhatsApp consent for ${contactNumber}:`,
        consentError
      );
    }
  }

  // ── Real-time push ───────────────────────────────────────────────────────
  emitSocketEvent(
    req,
    'whatsapp:new_message',
    {
      message: upsertedMessage.toObject(),
      organizationId: account.organizationId,
      optOut: inboundText === 'stop',
    },
    `org:${account.organizationId}`,
  );

  console.info(
    `[WhatsApp Webhook] Inbound message ${MessageSid} from ${contactNumber} → ${ourNumber}`,
  );

  return ackTwilio(res);
}

/**
 * Processes a Twilio status callback for an outbound message.
 *
 * Twilio POST body contains (among others):
 *   MessageSid, MessageStatus, ErrorCode?, ErrorMessage?
 *
 * Steps:
 *   1. Update the `status` (and optionally `errorCode`) on the existing log.
 *   2. Emit Socket.io `whatsapp:status_update` event.
 *
 * Note: if the document does not exist yet (race condition where the
 * status callback arrives before the API response is persisted), we do
 * a full upsert so nothing is lost.
 */
async function handleStatusCallback(req, account, res) {
  const {
    MessageSid,
    MessageStatus,
    To,
    From,
    ErrorCode = null,
    ErrorMessage = null,
  } = req.body;

  const $set = { status: MessageStatus };
  if (ErrorCode) $set.errorCode = ErrorCode;
  if (ErrorMessage) $set.errorMessage = ErrorMessage;
  if (MessageStatus === 'delivered' || MessageStatus === 'read') {
    $set.deliveredAt = new Date();
  }

  const updatedMessage = await WhatsAppMessage.findOneAndUpdate(
    {
      organizationId: account.organizationId,
      providerSid: MessageSid,
    },
    {
      $set,
      // Provide safe defaults if this is the first time we see this SID
      // (rare race condition between API response and status callback).
      $setOnInsert: {
        organizationId: account.organizationId,
        provider: 'twilio',
        providerSid: MessageSid,
        fromNumber: stripWaPrefix(From),
        toNumber: stripWaPrefix(To),
        ourNumber: stripWaPrefix(From),
        contactNumber: stripWaPrefix(To),
        direction: 'outbound',
        body: '',
        sentAt: new Date(),
      },
    },
    { upsert: true, new: true }
  );

  // ── Real-time push ───────────────────────────────────────────────────────
  emitSocketEvent(
    req,
    'whatsapp:status_update',
    {
      messageSid: MessageSid,
      status: MessageStatus,
      organizationId: account.organizationId,
    },
    `org:${account.organizationId}`,
  );

  console.info(
    `[WhatsApp Webhook] Status update ${MessageSid} → ${MessageStatus}`,
    ErrorCode ? `(error ${ErrorCode}: ${ErrorMessage})` : '',
  );

  return ackTwilio(res);
}

// ─── Main Webhook Handler ─────────────────────────────────────────────────────

/**
 * POST /api/webhooks/whatsapp
 *
 * Entry point for all Twilio WhatsApp webhook events.
 * Route must be mounted *without* express.json() — Twilio sends
 * application/x-www-form-urlencoded and the signature is computed
 * over the raw key-value pairs.
 *
 * Recommended Express setup:
 *   app.use('/api/webhooks/whatsapp', express.urlencoded({ extended: false }));
 *   app.post('/api/webhooks/whatsapp', handleWhatsAppWebhook);
 */
export async function handleWhatsAppWebhook(req, res) {
  try {
    const { MessageSid, From, To, MessageStatus } = req.body;

    // ── Validate required fields ─────────────────────────────────────────
    if (!MessageSid || !From || !To) {
      console.warn('[WhatsApp Webhook] Missing required fields — ignoring.');
      // Return 200 so Twilio does not retry a fundamentally malformed request.
      return ackTwilio(res);
    }

    const ourNumber = stripWaPrefix(To);

    // ── Look up the TwilioAccount for this receiving number ──────────────
    const account = await findAccountByNumber(ourNumber);

    if (!account) {
      // Unknown number — not a number we manage. Ack so Twilio stops retrying.
      console.warn(
        `[WhatsApp Webhook] No TwilioAccount found for number ${ourNumber}. Ignoring.`,
      );
      return ackTwilio(res);
    }

    // ── Validate Twilio signature ────────────────────────────────────────
    // Skip in test environments where TWILIO_SKIP_SIG_VALIDATION=true
    if (process.env.TWILIO_SKIP_SIG_VALIDATION !== 'true') {
      const authToken = decrypt(account.authTokenEncrypted);
      console.log("authToken :", authToken);
      if (!isTwilioSignatureValid(authToken, req)) {
        console.warn('[WhatsApp Webhook] Invalid Twilio signature — rejecting.');
        return res.status(403).json({ error: 'Forbidden' });
      }
    }

    // ── Route to the correct sub-handler ─────────────────────────────────
    //
    // Twilio populates `MessageStatus` on status callbacks (outbound updates)
    // and omits it (or sets it to "received") on genuine inbound messages.
    // The presence of `Body` or `NumMedia` > 0 is the most reliable inbound
    // signal, but checking MessageStatus against our known set is simpler.
    const isStatusCallback =
      MessageStatus && STATUS_CALLBACK_STATUSES.has(MessageStatus) &&
      MessageStatus !== 'received';

    if (isStatusCallback) {
      return await handleStatusCallback(req, account, res);
    } else {
      return await handleInboundMessage(req, account, res);
    }

  } catch (err) {
    console.error('[WhatsApp Webhook] Unhandled error:', err);
    // Still return 200 with TwiML to prevent Twilio retry storms on
    // transient errors (e.g. DB blip). Log the error for alerting instead.
    return ackTwilio(res);
  }
}