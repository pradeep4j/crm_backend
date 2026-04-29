/**
 * twilio.service.js
 *
 * All business logic for the Twilio integration.
 * Controllers stay thin — they validate, call a service method, respond.
 *
 * Dependencies:
 *   twilio        — Official Twilio Node helper library
 *   crypto-js     — AES encrypt/decrypt (same util as JustCall)
 *   mongoose      — already initialised by app bootstrap
 */

import twilio from 'twilio';
import CryptoJS from 'crypto-js';
import { TwilioAccount, TwilioCallLog, TwilioMessageLog } from '../models/twilio.model.js';
import { communicationsSyncQueue } from '../../../queues/CommunicationsSync.queue.js';

const ENCRYPTION_KEY = process.env.TWILIO_ENCRYPTION_KEY; // 32-byte secret in env
const PAGE_SIZE = 100;

// ─── Encryption helpers ───────────────────────────────────────────────────────

function encrypt(text) {
  return CryptoJS.AES.encrypt(text, ENCRYPTION_KEY).toString();
}

export function decrypt(cipherText) {
  const bytes = CryptoJS.AES.decrypt(cipherText, ENCRYPTION_KEY);
  return bytes.toString(CryptoJS.enc.Utf8);
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function deriveContactNumber(record, selectedNumbers) {
  const from = record.from || record.fromNumber || null;
  const to   = record.to   || record.toNumber   || null;
  if (!from && !to) return null;
 
  // If "to" is one of our numbers, the contact is "from" (inbound call/message)
  if (to && selectedNumbers.includes(to))   return from;
  // If "from" is one of our numbers, the contact is "to" (outbound call/message)
  if (from && selectedNumbers.includes(from)) return to;
 
  // Fallback: can't determine — store whichever is non-null (normalizer can re-derive)
  return to || from;
}

function normaliseDirection(direction) {
  if (!direction) return null;
  if (direction === 'inbound') return 'inbound';
  if (direction.startsWith('outbound')) return 'outbound';
  return direction; // pass through any unexpected values unchanged
}
 

function normaliseDeliveryStatus(status) {
  const map = {
    queued:      'pending',
    sending:     'pending',
    sent:        'sent',
    delivered:   'delivered',
    undelivered: 'bounced',
    failed:      'failed',
    received:    'delivered', // inbound messages are "received" — treat as delivered
    read:        'read',
  };
  return map[status] || 'pending';
}

// ─── Twilio client (per-request, credentials injected) ────────────────────────

function twilioClient(accountSid, authToken) {
  return twilio(accountSid, authToken);
}

/**
 * Resolves and returns a live Twilio client + account doc for a userId.
 * Throws 403 if the integration is not connected.
 */
async function getClient(userId) {
  const account = await TwilioAccount.findOne({ userId }).lean();

  if (!account || !account.isConnected) {
    throw Object.assign(new Error('Twilio integration not connected.'), { status: 403 });
  }

  const accountSid = decrypt(account.accountSidEncrypted);
  const authToken  = decrypt(account.authTokenEncrypted);

  return { client: twilioClient(accountSid, authToken), account };
}

// ─── E.164 guard ─────────────────────────────────────────────────────────────

function assertE164(number, field = 'number') {
  if (!number || !/^\+[1-9]\d{7,14}$/.test(number.trim())) {
    throw Object.assign(
      new Error(`'${field}' must be a valid E.164 phone number (e.g. +15550001234).`),
      { status: 400 }
    );
  }
}

// ─── Connection & Auth ────────────────────────────────────────────────────────

/**
 * GET /api/integrations/twilio/status
 */
export async function getStatus(userId, organizationId) {
  const account = await TwilioAccount.findOne({ userId, organizationId }).lean();

  if (!account || !account.isConnected) {
    return { connected: false };
  }

  return {
    connected:        true,
    account_name:     account.accountName,
    account_status:   account.accountStatus,
    sync_status:      account.syncStatus,
    last_synced:      account.lastSyncedAt,
    selected_numbers: account.selectedNumbers,
  };
}

/**
 * POST /api/integrations/twilio/verify
 * Step 1 of onboarding:
 *   - Validates credentials against Twilio
 *   - Persists encrypted keys (NOT yet marked connected)
 *   - Returns available phone numbers so the user can pick
 *
 * Body: { accountSid, authToken, apiKey?, apiSecret? }
 */
export async function verifyCredentials(userId, { accountSid, authToken, apiKey, apiSecret }) {
  let client;

  console.log(accountSid, authToken, apiKey, apiSecret);


  if (apiKey && apiSecret) {
    client = twilio(apiKey, apiSecret, { accountSid });
  } else {
    client = twilio(accountSid, authToken);
  }

  let twilioAccountInfo;
  try {
    // Fetch the account info — this validates the credentials
    twilioAccountInfo = await client.api.accounts(accountSid).fetch();
  } catch (err) {
    const status = err.status || err.code;
    if (status === 401 || status === 403 || status === 20003) {
      throw Object.assign(new Error('Invalid Twilio credentials.'), { status: 401 });
    }
    throw err;
  }

  // Fetch the available incoming phone numbers
  const numberRecords = await client.incomingPhoneNumbers.list({ limit: 100 });

  const numbers = numberRecords.map((n) => ({
    sid:          n.sid,
    number:       n.phoneNumber,
    friendlyName: n.friendlyName || n.phoneNumber,
    capabilities: n.capabilities,
  }));

  const setFields = {
    accountSidEncrypted: encrypt(accountSid),
    authTokenEncrypted:  encrypt(authToken),
    accountName:         twilioAccountInfo.friendlyName || null,
    accountStatus:       twilioAccountInfo.status       || null,
    isConnected:         false,
  };

  // Persist API Key / Secret only if provided (optional scoped access)
  if (apiKey)    setFields.apiKeyEncrypted    = encrypt(apiKey);
  if (apiSecret) setFields.apiSecretEncrypted = encrypt(apiSecret);

  await TwilioAccount.findOneAndUpdate(
    { userId },
    { $set: setFields },
    { upsert: true, new: true }
  );

  return { numbers };
}

/**
 * POST /api/integrations/twilio/finalize
 * Step 2 of onboarding:
 *   - Persists selected numbers, marks account connected
 *   - Enqueue a full historical sync job here when your queue is ready
 *
 * Body: { selectedNumbers: string[], organizationId: string }
 */
export async function finalizeSetup(userId, { selectedNumbers, organizationId }) {
  const account = await TwilioAccount.findOneAndUpdate(
    { userId },
    {
      $set: {
        organizationId,
        selectedNumbers,
        isConnected: true,
        syncStatus:  'idle',
        syncError:   null,
      },
    },
    { new: true }
  );

  if (!account) {
    throw Object.assign(
      new Error('No pending Twilio setup found. Please verify credentials first.'),
      { status: 400 }
    );
  }

  // Enqueue to the shared queue, passing 'twilio' as the provider
  await communicationsSyncQueue.add(
    'full-sync', // job.name dictates the strategy
    { 
      provider: 'twilio', // job.data dictates the target provider
      userId: userId.toString(), 
      organizationId: organizationId.toString() 
    },
    { attempts: 3, backoff: { type: 'exponential', delay: 5000 } }
  );

  return { connected: true, account_name: account.accountName };
}

/**
 * POST /api/integrations/twilio/disconnect
 * Wipes credentials and marks as disconnected.
 * Logs are kept in DB for historical reference.
 */
export async function disconnect(userId) {
  await TwilioAccount.findOneAndUpdate(
    { userId },
    {
      $set: {
        accountSidEncrypted:  '',
        authTokenEncrypted:   '',
        apiKeyEncrypted:      null,
        apiSecretEncrypted:   null,
        isConnected:          false,
        syncStatus:           'idle',
        selectedNumbers:      [],
      },
    }
  );
  return { disconnected: true };
}

// ─── Call Logs ────────────────────────────────────────────────────────────────

/**
 * GET /api/integrations/twilio/calls
 * Queries local DB (synced from Twilio).
 */
export async function getCallLogs(userId, query) {
  const {
    page         = 1,
    per_page     = 25,
    search,
    from_datetime,
    to_datetime,
    status,
    direction,
    twilio_number,
    contact_number,
    duration_from,
    duration_to,
  } = query;

  const filter = { userId };

  if (from_datetime || to_datetime) {
    filter.created_at = {};
    if (from_datetime) filter.created_at.$gte = new Date(from_datetime);
    if (to_datetime)   filter.created_at.$lte = new Date(to_datetime);
  }
  if (status)         filter.status         = status;
  if (direction)      filter.direction      = direction;
  if (twilio_number)  filter.twilio_number  = twilio_number;
  if (contact_number) filter.contact_number = contact_number;
  if (duration_from != null || duration_to != null) {
    filter.duration = {};
    if (duration_from != null) filter.duration.$gte = Number(duration_from);
    if (duration_to   != null) filter.duration.$lte = Number(duration_to);
  }
  if (search) {
    const re = new RegExp(search, 'i');
    filter.$or = [{ contact_name: re }, { contact_number: re }];
  }

  const limit = Math.min(Number(per_page) || 25, 100);
  const skip  = (Math.max(Number(page) || 1, 1) - 1) * limit;

  const [data, total] = await Promise.all([
    TwilioCallLog.find(filter)
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    TwilioCallLog.countDocuments(filter),
  ]);

  return { data, total, page: Number(page), per_page: limit };
}

// ─── Message Logs ─────────────────────────────────────────────────────────────

/**
 * GET /api/integrations/twilio/messages
 * Queries local DB (synced from Twilio).
 */
export async function getMessageLogs(userId, query) {
  const {
    page           = 1,
    per_page       = 25,
    search,
    from_datetime,
    to_datetime,
    direction,
    twilio_number,
    contact_number,
    status,
  } = query;

  const filter = { userId };

  if (from_datetime || to_datetime) {
    filter.created_at = {};
    if (from_datetime) filter.created_at.$gte = new Date(from_datetime);
    if (to_datetime)   filter.created_at.$lte = new Date(to_datetime);
  }
  if (direction)      filter.direction      = direction;
  if (twilio_number)  filter.twilio_number  = twilio_number;
  if (contact_number) filter.contact_number = contact_number;
  if (status)         filter.status         = status;
  if (search) {
    const re = new RegExp(search, 'i');
    filter.$or = [{ contact_name: re }, { contact_number: re }];
  }

  const limit = Math.min(Number(per_page) || 25, 100);
  const skip  = (Math.max(Number(page) || 1, 1) - 1) * limit;

  const [data, total] = await Promise.all([
    TwilioMessageLog.find(filter)
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    TwilioMessageLog.countDocuments(filter),
  ]);

  return { data, total, page: Number(page), per_page: limit };
}

// ─── Analytics ────────────────────────────────────────────────────────────────

/**
 * GET /api/integrations/twilio/analytics/summary
 */
export async function getCommsSummary(userId, { from_datetime, to_datetime } = {}) {
  const dateFilter = {};
  if (from_datetime) dateFilter.$gte = new Date(from_datetime);
  if (to_datetime)   dateFilter.$lte = new Date(to_datetime);

  const baseFilter = { userId };
  if (Object.keys(dateFilter).length) baseFilter.created_at = dateFilter;

  const [callStats, messageStats] = await Promise.all([
    TwilioCallLog.aggregate([
      { $match: baseFilter },
      {
        $group: {
          _id:          null,
          totalCalls:   { $sum: 1 },
          missedCalls:  { $sum: { $cond: [{ $in: ['$status', ['busy', 'no-answer', 'failed', 'canceled']] }, 1, 0] } },
          totalDuration: { $sum: '$duration' },
          callsByStatus: { $push: '$status' },
        },
      },
    ]),
    TwilioMessageLog.aggregate([
      { $match: baseFilter },
      {
        $group: {
          _id:          null,
          smsSent:      { $sum: { $cond: [{ $in: ['$direction', ['outbound-api', 'outbound-reply']] }, 1, 0] } },
          smsReceived:  { $sum: { $cond: [{ $eq: ['$direction', 'inbound'] }, 1, 0] } },
        },
      },
    ]),
  ]);

  const calls    = callStats[0]    || {};
  const messages = messageStats[0] || {};

  return {
    totalCalls:    calls.totalCalls    || 0,
    missedCalls:   calls.missedCalls   || 0,
    totalDuration: calls.totalDuration || 0,
    smsSent:       messages.smsSent    || 0,
    smsReceived:   messages.smsReceived || 0,
  };
}

// ─── Numbers ──────────────────────────────────────────────────────────────────

/**
 * GET /api/integrations/twilio/numbers
 * Returns numbers from local account doc (avoids a live Twilio API call).
 */
export async function getNumbers(userId) {
  const account = await TwilioAccount.findOne({ userId }).lean();
  if (!account) return { numbers: [] };
  return { numbers: account.selectedNumbers || [] };
}

// ─── Outbound Actions ─────────────────────────────────────────────────────────

/**
 * POST /api/integrations/twilio/call
 * Initiates an outbound call and immediately upserts a provisional log record.
 *
 * Body: { to, from, twiml_url? }
 */
export async function initiateCall(userId, { to, from, twiml_url } = {}) {
  assertE164(to,   'to');
  assertE164(from, 'from');

  const { client } = await getClient(userId);

  const callParams = {
    to:   to.trim(),
    from: from.trim(),
    // twiml_url is optional — fall back to a sensible default TwiML if not provided
    url:  twiml_url || process.env.TWILIO_DEFAULT_TWIML_URL,
  };

  let callRecord;
  try {
    callRecord = await client.calls.create(callParams);
  } catch (err) {
    const message = err.message || 'Twilio rejected the call request.';
    throw Object.assign(new Error(message), { status: err.status || 502 });
  }

  // Upsert provisional record — sync worker will update it with final status
  await TwilioCallLog.updateOne(
    { userId, callSid: callRecord.sid },
    {
      $set: {
        contact_number: to.trim(),
        twilio_number:  from.trim(),
        direction:      'outbound-api',
        status:         callRecord.status || 'queued',
        duration:       0,
        created_at:     callRecord.startTime || new Date(),
      },
    },
    { upsert: true }
  );

  return {
    callSid: callRecord.sid,
    status:  callRecord.status || 'queued',
    message: 'Call initiated successfully.',
  };
}

/**
 * POST /api/integrations/twilio/message/send
 * Sends an outbound SMS/MMS and immediately upserts a provisional log record.
 *
 * Body: { to, from, body, mediaUrl? }
 */
export async function sendMessage(userId, { to, from, body, mediaUrl } = {}) {
  assertE164(to,   'to');
  assertE164(from, 'from');

  if (!body || !body.trim()) {
    throw Object.assign(new Error("'body' cannot be empty."), { status: 400 });
  }
  if (body.trim().length > 1600) {
    throw Object.assign(new Error("'body' exceeds the 1600-character limit."), { status: 400 });
  }

  const { client } = await getClient(userId);

  const msgParams = {
    to:   to.trim(),
    from: from.trim(),
    body: body.trim(),
  };
  if (mediaUrl) msgParams.mediaUrl = [mediaUrl];

  let msgRecord;
  try {
    msgRecord = await client.messages.create(msgParams);
  } catch (err) {
    const message = err.message || 'Twilio rejected the message request.';
    throw Object.assign(new Error(message), { status: err.status || 502 });
  }

  const isMms = Boolean(mediaUrl);

  // Upsert provisional record
  await TwilioMessageLog.updateOne(
    { userId, messageSid: msgRecord.sid },
    {
      $set: {
        contact_number: to.trim(),
        twilio_number:  from.trim(),
        type:           isMms ? 'mms' : 'sms',
        direction:      'outbound-api',
        status:         msgRecord.status || 'queued',
        message_body:   body.trim(),
        media_urls:     mediaUrl ? [mediaUrl] : [],
        created_at:     msgRecord.dateCreated || new Date(),
      },
    },
    { upsert: true }
  );

  return {
    messageSid: msgRecord.sid,
    status:     msgRecord.status || 'queued',
    message:    'Message sent successfully.',
  };
}

// ─── Sync helpers (called by queue workers) ───────────────────────────────────

export async function updateTwilioSyncCursor(userId, { callCursor, messageCursor } = {}) {
  const update = { lastSyncedAt: new Date(), syncStatus: 'idle', syncError: null };
  if (callCursor    !== undefined) update.callSyncCursor    = callCursor;
  if (messageCursor !== undefined) update.messageSyncCursor = messageCursor;
  await TwilioAccount.findOneAndUpdate({ userId }, { $set: update });
}

export async function setTwilioSyncStatus(userId, status, error = null) {
  await TwilioAccount.findOneAndUpdate(
    { userId },
    { $set: { syncStatus: status, syncError: error } }
  );
}

export async function syncTwilioCallPage(userId, { pageUri = null, from_datetime = null, numberOverride = null } = {}) {
  const { client, account } = await getClient(userId);
 
  let calls;
  let nextPageUri = null;
 
  if (pageUri) {
    // Twilio's helper library can fetch arbitrary pages by URI
    const response = await client.request({ method: 'GET', uri: pageUri });
    calls       = response.body?.calls        || [];
    nextPageUri = response.body?.next_page_uri || null;
  } else {
    // First page — build params from scratch
    const params = { pageSize: PAGE_SIZE };
    if (from_datetime) params.dateCreatedAfter = new Date(from_datetime).toISOString();
    if (numberOverride) {
      // Twilio doesn't have a single "number" filter; calls have To + From.
      // We fetch by `to` (inbound to our number) and separately by `from`
      // in a second pass if needed. For the initial implementation we filter
      // by `to` (most inbound calls land here) and let the normalizer handle
      // outbound direction enrichment.
      params.to = numberOverride;
    }
 
    const listResponse = await client.calls.page(params);
    calls       = listResponse.instances     || [];
    nextPageUri = listResponse.nextPageUrl    || null; // null on last page
  }
 
  if (calls.length === 0) return { nextPageUri: null };
 
  const ops = calls.map((c) => {
    // Twilio duration is a string ("90") or integer
    const durationSec = c.duration ? parseInt(c.duration, 10) : 0;
 
    return {
      updateOne: {
        filter: { userId, callSid: c.sid },
        update: {
          $set: {
            raw:            c,
            callSid:        c.sid                   || null,
            accountSid:     c.accountSid            || account.accountSid || null,
            // Normalise direction: Twilio uses 'inbound' | 'outbound-api' | 'outbound-dial'
            direction:      normaliseDirection(c.direction),
            status:         c.status                || null, // completed | busy | no-answer | failed | canceled
            fromNumber:     c.from                  || null,
            toNumber:       c.to                    || null,
            // contactNumber = the non-Twilio side of the call
            contactNumber:  deriveContactNumber(c, account.selectedNumbers || []),
            duration:       durationSec,
            price:          c.price                 || null, // negative string e.g. "-0.0085"
            priceUnit:      c.priceUnit             || null,
            recordingUrl:   null, // populated by a separate webhook / recording fetch if needed
            forwardedFrom:  c.forwardedFrom         || null,
            callerName:     c.callerName            || null,
            // Twilio doesn't surface agent info at the call level — left null for normalizer
            agentId:        null,
            agentName:      null,
            startTime:      c.startTime   ? new Date(c.startTime)   : null,
            endTime:        c.endTime     ? new Date(c.endTime)      : null,
            dateCreated:    c.dateCreated ? new Date(c.dateCreated)  : new Date(),
            dateUpdated:    c.dateUpdated ? new Date(c.dateUpdated)  : null,
          },
        },
        upsert: true,
      },
    };
  });
 
  await TwilioCallLog.bulkWrite(ops, { ordered: false });
 
  return { nextPageUri };
}

export async function syncTwilioMessagePage(userId, { pageUri = null, from_datetime = null, numberOverride = null } = {}) {
  const { client, account } = await getClient(userId);
 
  let messages;
  let nextPageUri = null;
 
  if (pageUri) {
    const response = await client.request({ method: 'GET', uri: pageUri });
    messages    = response.body?.messages     || [];
    nextPageUri = response.body?.next_page_uri || null;
  } else {
    const params = { pageSize: PAGE_SIZE };
    if (from_datetime) params.dateSentAfter = new Date(from_datetime).toISOString();
    if (numberOverride) params.to = numberOverride;
 
    const listResponse = await client.messages.page(params);
    messages    = listResponse.instances  || [];
    nextPageUri = listResponse.nextPageUrl || null;
  }
 
  if (messages.length === 0) return { nextPageUri: null };
 
  const ops = messages.map((m) => ({
    updateOne: {
      filter: { userId, messageSid: m.sid },
      update: {
        $set: {
          raw: m,
          messageSid: m.sid,

          // Provider-style (for schema compatibility)
          contact_number: deriveContactNumber(m, account.selectedNumbers || []),
          twilio_number: m.from,
          message_body: m.body,
          status: m.status,

          // Canonical (your internal format)
          fromNumber: m.from,
          toNumber: m.to,
          contactNumber: deriveContactNumber(m, account.selectedNumbers || []),
          messageBody: m.body,
          deliveryStatus: normaliseDeliveryStatus(m.status),

          direction: normaliseDirection(m.direction),
          media_urls: [],
          price: m.price || null,
          price_unit: m.priceUnit || null,
          created_at: m.dateCreated ? new Date(m.dateCreated) : new Date(),
        },
      },
      upsert: true,
    },
  }));
 
  await TwilioMessageLog.bulkWrite(ops, { ordered: false });
 
  return { nextPageUri };
}