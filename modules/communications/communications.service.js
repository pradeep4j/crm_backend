/**
 * communications.service.js
 *
 * All business logic for the Communications module.
 * Controllers stay thin — they validate, call a service method, respond.
 *
 * Dependencies expected in the project:
 *   axios          — HTTP client for JustCall REST API
 *   crypto-js      — AES encrypt/decrypt for API key storage
 *   bull           — queue producer (workers live in /queues)
 *   mongoose       — already initialised by app bootstrap
 */

import axios from 'axios';
import CryptoJS from 'crypto-js';
import { JustCallAccount, CallLog, SmsLog } from './communications.model.js';
import { communicationsSyncQueue } from '../../queues/CommunicationsSync.queue.js';

import { MasterCall } from '../../models/MasterCalls.model.js';
import { MasterSms } from '../../models/MasterSms.model.js';

const JUSTCALL_V1 = 'https://api.justcall.io/v1';
const JUSTCALL_V2 = 'https://api.justcall.io/v2.1';
const ENCRYPTION_KEY = process.env.JUSTCALL_ENCRYPTION_KEY; // 32-byte secret in env

// ─── Encryption helpers ───────────────────────────────────────────────────────

function encrypt(text) {
  return CryptoJS.AES.encrypt(text, ENCRYPTION_KEY).toString();
}

function decrypt(cipherText) {
  const bytes = CryptoJS.AES.decrypt(cipherText, ENCRYPTION_KEY);
  return bytes.toString(CryptoJS.enc.Utf8);
}

// ─── JustCall HTTP client (per-request, credentials injected) ─────────────────

function justcallClient(apiKey, apiSecret, version = 'v2') {
  return axios.create({
    baseURL: version === 'v2' ? JUSTCALL_V2 : JUSTCALL_V1,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `${apiKey}:${apiSecret}`,
    },
    timeout: 15_000,
  });
}

// Resolve decrypted credentials for a userId
// 1. Add 'version' to the arguments (default it to 'v2' to be safe)
async function getClient(userId, version = 'v2') {
  const account = await JustCallAccount.findOne({ userId }).lean();
  
  if (!account || !account.isConnected) {
    throw Object.assign(new Error('JustCall integration not connected.'), { status: 403 });
  }
  
  const apiKey    = decrypt(account.apiKeyEncrypted);
  const apiSecret = decrypt(account.apiSecretEncrypted);
  
  // 2. Pass the version into justcallClient here
  return { 
    client: justcallClient(apiKey, apiSecret, version), 
    account 
  };
}

// ─── Connection & Auth ────────────────────────────────────────────────────────

/**
 * GET /api/integrations/justcall/status
 * Returns connection state + basic account info for the UI header.
 */
export async function getStatus(userId, organizationId) {
  // Query by both userId and organizationId to get the specific connection
  const account = await JustCallAccount.findOne({ userId, organizationId }).lean();
  
  if (!account || !account.isConnected) {
    return { connected: false };
  }
  
  return {
    connected:        true,
    account_name:     account.accountName,
    account_email:    account.accountEmail,
    sync_status:      account.syncStatus,
    last_synced:      account.lastSyncedAt,
    selected_numbers: account.selectedNumbers,
  };
}

/**
 * POST /api/integrations/justcall/verify
 * Step 1 of onboarding:
 *   - Validates credentials against JustCall
 *   - Persists encrypted keys (NOT yet marked connected)
 *   - Returns available phone numbers so the user can pick
 */

export async function verifyCredentials(userId, { apiKey, apiSecret }) {
  // Use v2.1 for credential check — confirmed GET endpoint
  const clientV2 = justcallClient(apiKey, apiSecret, 'v2');
  const clientV1 = justcallClient(apiKey, apiSecret, 'v1');

  try {
    // Step 1: Verify credentials via v2.1 users (GET — works correctly)
    await clientV2.get('/users');

    // Step 2: Fetch phone numbers via v1 — must be POST with body
    const { data: numbersResponse } = await clientV1.post('/numbers/list', {
      page: 1,
      per_page: 100,
    });

    const numbers = (numbersResponse?.data || []).map((n) => ({
      id:     n.id,
      number: n.phone,
      name:   n.custom_name || n.friendly_name || n.phone,
    }));

    await JustCallAccount.findOneAndUpdate(
      { userId },
      {
        $set: {
          apiKeyEncrypted:    encrypt(apiKey),
          apiSecretEncrypted: encrypt(apiSecret),
          isConnected:        false,
        },
      },
      { upsert: true, new: true }
    );

    return { numbers };
  } catch (err) {
    const status = err.response?.status;
    if (status === 401 || status === 403) {
      throw Object.assign(new Error('Invalid JustCall API credentials.'), { status: 401 });
    }
    throw err;
  }
}

/**
 * POST /api/integrations/justcall/finalize
 * Step 2 of onboarding:
 *   - Persists the numbers the user selected
 *   - Marks account as connected
 *   - Enqueues a full historical sync job
 */
export async function finalizeSetup(userId, { selectedNumbers, organizationId }) {
  const account = await JustCallAccount.findOneAndUpdate(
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
    throw Object.assign(new Error('No pending JustCall setup found. Please verify credentials first.'), { status: 400 });
  }

  // Enqueue to the shared queue, passing 'justcall' as the provider
  await communicationsSyncQueue.add(
    'full-sync', // job.name dictates the strategy
    { 
      provider: 'justcall', // job.data dictates the target provider
      userId: userId.toString(), 
      organizationId: organizationId.toString() 
    },
    { attempts: 3, backoff: { type: 'exponential', delay: 5000 } }
  );

  return { connected: true, account_name: account.accountName };
}

/**
 * POST /api/integrations/justcall/disconnect
 * Wipes credentials and marks as disconnected.
 * Logs are intentionally kept in DB for historical reference.
 */
export async function disconnect(userId) {
  await JustCallAccount.findOneAndUpdate(
    { userId },
    {
      $set: {
        apiKeyEncrypted:    '',
        apiSecretEncrypted: '',
        isConnected:        false,
        syncStatus:         'idle',
        selectedNumbers:    [],
      },
    }
  );
  return { disconnected: true };
}

// ─── Call Logs ────────────────────────────────────────────────────────────────

/**
 * Formats a MasterCall document back to the legacy CallLog structure expected by the frontend.
 */
const formatLegacyCallLog = (doc) => ({
  ...doc,
  created_at: doc.startTime,
  contact_number: doc.contactNumber,
  contact_name: doc.fanProfileId?.displayName || '',
  call_type: doc.status === 'missed' ? 'Missed' : doc.direction === 'inbound' ? 'Incoming' : 'Outgoing',
  justcall_number: doc.direction === 'inbound' ? doc.toNumber : doc.fromNumber,
  agent_id: doc.agentId,
  is_contacted: doc.status === 'completed' ? 1 : 0,
  fanProfileId: doc.fanProfileId?._id || doc.fanProfileId
});

export async function getCallLogs(userId, query) {
  const {
    page = 1,
    per_page = 25,
    search,
    from_datetime,
    to_datetime,
    call_type,
    direction,
    justcall_number,
    contact_number,
    agent_id,
    is_contacted,
    duration_from,
    duration_to,
  } = query;

  const filter = { userId };

  // 1. Search mappings
  if (search) {
    const re = new RegExp(search, 'i');
    filter.$or = [{ contactNumber: re }, { agentName: re }];
  }

  // 2. Date mappings (uses startTime instead of created_at)
  if (from_datetime || to_datetime) {
    filter.startTime = {};
    if (from_datetime) filter.startTime.$gte = new Date(from_datetime);
    if (to_datetime)   filter.startTime.$lte = new Date(to_datetime);
  }

  // 3. Status/Direction mappings
  if (call_type) {
    const typeLower = call_type.toLowerCase();
    if (typeLower === 'missed') filter.status = 'missed';
    else if (typeLower === 'incoming') filter.direction = 'inbound';
    else if (typeLower === 'outgoing') filter.direction = 'outbound';
  }

  if (direction) {
    filter.direction = direction.toLowerCase() === 'incoming' ? 'inbound' : 
                       (direction.toLowerCase() === 'outgoing' ? 'outbound' : direction);
  }

  // 4. Phone number mappings
  if (justcall_number) {
    filter.$or = filter.$or || [];
    filter.$or.push({ fromNumber: justcall_number }, { toNumber: justcall_number });
  }
  if (contact_number) filter.contactNumber = contact_number;

  // 5. Agent & Metrics
  if (agent_id != null) filter.agentId = String(agent_id); // agentId is a String in MasterCall
  
  if (is_contacted != null) {
    filter.status = Number(is_contacted) === 1 ? 'completed' : { $ne: 'completed' };
  }
  
  if (duration_from != null || duration_to != null) {
    filter.duration = {};
    if (duration_from != null) filter.duration.$gte = Number(duration_from);
    if (duration_to   != null) filter.duration.$lte = Number(duration_to);
  }

  const skip  = (Number(page) - 1) * Number(per_page);
  const limit = Number(per_page);

  const [rawDocs, total] = await Promise.all([
    MasterCall.find(filter)
      .sort({ startTime: -1 })
      .skip(skip)
      .limit(limit)
      .populate('fanProfileId', 'displayName')
      .lean(),
    MasterCall.countDocuments(filter),
  ]);

  // Format array payload back to legacy format
  const data = rawDocs.map(formatLegacyCallLog);

  return { data, total, page: Number(page), per_page: limit };
}

// ─── SMS Logs ─────────────────────────────────────────────────────────────────

/**
 * Formats a MasterSms document back to the legacy SmsLog structure expected by the frontend.
 */
const formatLegacySmsLog = (doc) => ({
  ...doc,
  created_at: doc.sentAt,
  contact_number: doc.contactNumber,
  contact_name: doc.fanProfileId?.displayName || '',
  justcall_number: doc.direction === 'inbound' ? doc.toNumber : doc.fromNumber,
  type: doc.messageType,
  agent_id: doc.agentId,
  fanProfileId: doc.fanProfileId?._id || doc.fanProfileId
});

export async function getSmsLogs(userId, query) {
  const {
    page = 1,
    per_page = 25,
    search,
    from_datetime,
    to_datetime,
    direction,
    justcall_number,
    contact_number,
    agent_id,
    type,
  } = query;

  const filter = { userId };

  if (search) {
    const re = new RegExp(search, 'i');
    filter.$or = [{ contactNumber: re }, { agentName: re }];
  }
  
  // Maps to sentAt instead of created_at
  if (from_datetime || to_datetime) {
    filter.sentAt = {};
    if (from_datetime) filter.sentAt.$gte = new Date(from_datetime);
    if (to_datetime)   filter.sentAt.$lte = new Date(to_datetime);
  }
  
  if (direction) filter.direction = direction;
  
  if (justcall_number) {
    filter.$or = filter.$or || [];
    filter.$or.push({ fromNumber: justcall_number }, { toNumber: justcall_number });
  }
  
  if (contact_number) filter.contactNumber = contact_number;
  if (type) filter.messageType = type;
  if (agent_id != null) filter.agentId = String(agent_id);

  const skip  = (Number(page) - 1) * Number(per_page);
  const limit = Number(per_page);

  const [rawDocs, total] = await Promise.all([
    MasterSms.find(filter)
      .sort({ sentAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('fanProfileId', 'displayName')
      .lean(),
    MasterSms.countDocuments(filter),
  ]);

  // Format array payload back to legacy format
  const data = rawDocs.map(formatLegacySmsLog);

  return { data, total, page: Number(page), per_page: limit };
}

// ─── Analytics / Summary ──────────────────────────────────────────────────────

export async function getCommsSummary(userId, { from_datetime, to_datetime }) {
  const callMatch = { userId };
  const smsMatch  = { userId };
  
  if (from_datetime || to_datetime) {
    const dateFilter = {};
    if (from_datetime) dateFilter.$gte = new Date(from_datetime);
    if (to_datetime)   dateFilter.$lte = new Date(to_datetime);
    
    callMatch.startTime = dateFilter;
    smsMatch.sentAt = dateFilter;
  }

  // Run all aggregations in parallel using the new Master models
  const [
    callStats,
    callsByTypeAgg,
    callsByHourAgg,
    callsByCountryAgg,
    smsStats,
    uniqueCallersArray,
  ] = await Promise.all([
    // Total + missed call counts
    MasterCall.aggregate([
      { $match: callMatch },
      {
        $group: {
          _id: null,
          totalCalls:  { $sum: 1 },
          missedCalls: { $sum: { $cond: [{ $eq: ['$status', 'missed'] }, 1, 0] } },
        },
      },
    ]),

    // Calls broken down by type (computed using direction & status to match legacy)
    MasterCall.aggregate([
      { $match: callMatch },
      {
        $project: {
          callType: {
            $switch: {
              branches: [
                { case: { $eq: ['$status', 'missed'] }, then: 'Missed' },
                { case: { $eq: ['$disposition', 'voicemail'] }, then: 'Voicemail' }, // optional depending on payload mapping
                { case: { $eq: ['$direction', 'inbound'] }, then: 'Incoming' },
                { case: { $eq: ['$direction', 'outbound'] }, then: 'Outgoing' }
              ],
              default: 'Incoming' // Safe fallback
            }
          }
        }
      },
      { $group: { _id: '$callType', count: { $sum: 1 } } },
    ]),

    // Calls by hour of day (dynamically extracted from startTime date object)
    MasterCall.aggregate([
      { $match: callMatch },
      { $group: { _id: { $hour: '$startTime' }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),

    // Calls by country (If E164/provider data is lacking, fallback to raw providerMetadata.country)
    MasterCall.aggregate([
      { $match: { ...callMatch, 'providerMetadata.country': { $ne: null } } },
      { $group: { _id: '$providerMetadata.country', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]),

    // SMS sent / received
    MasterSms.aggregate([
      { $match: smsMatch },
      {
        $group: {
          _id: null,
          smsSent:     { $sum: { $cond: [{ $eq: ['$direction', 'outbound'] }, 1, 0] } },
          smsReceived: { $sum: { $cond: [{ $eq: ['$direction', 'inbound'] }, 1, 0] } },
        },
      },
    ]),

    // Unique caller count (distinct contactNumber)
    MasterCall.distinct('contactNumber', { ...callMatch, contactNumber: { $ne: null } }),
  ]);

  // Reshape callsByType into legacy mapping { Incoming, Outgoing, Missed, Voicemail }
  const callTypeMap = {};
  for (const { _id, count } of callsByTypeAgg) {
    if (_id) callTypeMap[_id] = count;
  }

  // Reshape callsByHour into a 24-slot array (0-23)
  const callsByHour = Array(24).fill(0);
  for (const { _id, count } of callsByHourAgg) {
    if (_id >= 0 && _id < 24) callsByHour[_id] = count;
  }

  // Reshape callsByCountry into a plain object
  const callsByCountry = {};
  for (const { _id, count } of callsByCountryAgg) {
    callsByCountry[_id] = count;
  }

  // Return the exact required shape
  return {
    totalCalls:    callStats[0]?.totalCalls  || 0,
    missedCalls:   callStats[0]?.missedCalls || 0,
    smsSent:       smsStats[0]?.smsSent      || 0,
    smsReceived:   smsStats[0]?.smsReceived  || 0,
    uniqueCallers: uniqueCallersArray.length,

    // Donut chart data
    incoming:  callTypeMap['Incoming']  || 0,
    outgoing:  callTypeMap['Outgoing']  || 0,
    missed:    callTypeMap['Missed']    || 0,
    voicemail: callTypeMap['Voicemail'] || 0,

    callsByHour,
    callsByCountry,
  };
}

/**
 * GET /api/integrations/justcall/calls
 * Queries our local DB (already synced from JustCall).
 * All filters mirror the JustCall API params for consistency with the RTK slice.
 */
// export async function getCallLogs(userId, query) {
//   const {
//     page         = 1,
//     per_page     = 25,
//     search,
//     from_datetime,
//     to_datetime,
//     call_type,
//     direction,
//     justcall_number,
//     contact_number,
//     agent_id,
//     is_contacted,
//     duration_from,
//     duration_to,
//   } = query;

//   const filter = { userId };

//   if (search) {
//     const re = new RegExp(search, 'i');
//     filter.$or = [{ contact_name: re }, { contact_number: re }];
//   }
//   if (from_datetime || to_datetime) {
//     filter.created_at = {};
//     if (from_datetime) filter.created_at.$gte = new Date(from_datetime);
//     if (to_datetime)   filter.created_at.$lte = new Date(to_datetime);
//   }
//   if (call_type)       filter.call_type       = call_type;
//   if (direction)       filter.direction        = direction;
//   if (justcall_number) filter.justcall_number  = justcall_number;
//   if (contact_number)  filter.contact_number   = contact_number;
//   if (agent_id != null)     filter.agent_id    = Number(agent_id);
//   if (is_contacted != null) filter.is_contacted = Number(is_contacted);
//   if (duration_from != null || duration_to != null) {
//     filter.duration = {};
//     if (duration_from != null) filter.duration.$gte = Number(duration_from);
//     if (duration_to   != null) filter.duration.$lte = Number(duration_to);
//   }

//   const skip  = (Number(page) - 1) * Number(per_page);
//   const limit = Number(per_page);

//   const [data, total] = await Promise.all([
//     CallLog.find(filter)
//       .sort({ created_at: -1 })
//       .skip(skip)
//       .limit(limit)
//       .lean(),
//     CallLog.countDocuments(filter),
//   ]);

//   return { data, total, page: Number(page), per_page: limit };
// }

// // ─── SMS Logs ─────────────────────────────────────────────────────────────────

// /**
//  * GET /api/integrations/justcall/sms
//  */
// export async function getSmsLogs(userId, query) {
//   const {
//     page         = 1,
//     per_page     = 25,
//     search,
//     from_datetime,
//     to_datetime,
//     direction,
//     justcall_number,
//     contact_number,
//     agent_id,
//     is_contacted,
//     type,
//   } = query;

//   const filter = { userId };

//   if (search) {
//     const re = new RegExp(search, 'i');
//     filter.$or = [{ contact_name: re }, { contact_number: re }];
//   }
//   if (from_datetime || to_datetime) {
//     filter.created_at = {};
//     if (from_datetime) filter.created_at.$gte = new Date(from_datetime);
//     if (to_datetime)   filter.created_at.$lte = new Date(to_datetime);
//   }
//   if (direction)        filter.direction        = direction;
//   if (justcall_number)  filter.justcall_number  = justcall_number;
//   if (contact_number)   filter.contact_number   = contact_number;
//   if (type)             filter.type             = type;
//   if (agent_id != null)     filter.agent_id     = Number(agent_id);
//   if (is_contacted != null) filter.is_contacted = Number(is_contacted);

//   const skip  = (Number(page) - 1) * Number(per_page);
//   const limit = Number(per_page);

//   const [data, total] = await Promise.all([
//     SmsLog.find(filter)
//       .sort({ created_at: -1 })
//       .skip(skip)
//       .limit(limit)
//       .lean(),
//     SmsLog.countDocuments(filter),
//   ]);

//   return { data, total, page: Number(page), per_page: limit };
// }

// // ─── Analytics / Summary ──────────────────────────────────────────────────────

// /**
//  * GET /api/integrations/justcall/analytics/summary
//  * Runs MongoDB aggregation pipelines to compute insights panel data.
//  * Shape returned matches what InsightsPanel expects in the frontend.
//  */
// export async function getCommsSummary(userId, { from_datetime, to_datetime }) {
//   const dateFilter = {};
//   if (from_datetime) dateFilter.$gte = new Date(from_datetime);
//   if (to_datetime)   dateFilter.$lte = new Date(to_datetime);

//   const callMatch = { userId };
//   const smsMatch  = { userId };
//   if (Object.keys(dateFilter).length) {
//     callMatch.created_at = dateFilter;
//     smsMatch.created_at  = dateFilter;
//   }

//   // Run all aggregations in parallel
//   const [
//     callStats,
//     callsByTypeAgg,
//     callsByHourAgg,
//     callsByCountryAgg,
//     smsStats,
//     uniqueCallers,
//   ] = await Promise.all([
//     // Total + missed call counts
//     CallLog.aggregate([
//       { $match: callMatch },
//       {
//         $group: {
//           _id: null,
//           totalCalls:  { $sum: 1 },
//           missedCalls: { $sum: { $cond: [{ $eq: ['$call_type', 'Missed'] }, 1, 0] } },
//         },
//       },
//     ]),

//     // Calls broken down by type
//     CallLog.aggregate([
//       { $match: callMatch },
//       { $group: { _id: '$call_type', count: { $sum: 1 } } },
//     ]),

//     // Calls by hour of day (0–23)
//     CallLog.aggregate([
//       { $match: { ...callMatch, callHour: { $ne: null } } },
//       { $group: { _id: '$callHour', count: { $sum: 1 } } },
//       { $sort: { _id: 1 } },
//     ]),

//     // Calls by country
//     CallLog.aggregate([
//       { $match: { ...callMatch, country: { $ne: null } } },
//       { $group: { _id: '$country', count: { $sum: 1 } } },
//       { $sort: { count: -1 } },
//       { $limit: 10 },
//     ]),

//     // SMS sent / received
//     SmsLog.aggregate([
//       { $match: smsMatch },
//       {
//         $group: {
//           _id: null,
//           smsSent:     { $sum: { $cond: [{ $eq: ['$direction', 'outbound'] }, 1, 0] } },
//           smsReceived: { $sum: { $cond: [{ $eq: ['$direction', 'inbound'] }, 1, 0] } },
//         },
//       },
//     ]),

//     // Unique caller count (distinct contact_number across calls + sms)
//     CallLog.distinct('contact_number', { ...callMatch, contact_number: { $ne: null } }),
//   ]);

//   // Reshape callsByType into { Incoming, Outgoing, Missed, Voicemail }
//   const callTypeMap = {};
//   for (const { _id, count } of callsByTypeAgg) {
//     if (_id) callTypeMap[_id] = count;
//   }

//   // Reshape callsByHour into a 24-slot array
//   const callsByHour = Array(24).fill(0);
//   for (const { _id, count } of callsByHourAgg) {
//     if (_id >= 0 && _id < 24) callsByHour[_id] = count;
//   }

//   // Reshape callsByCountry into a plain object
//   const callsByCountry = {};
//   for (const { _id, count } of callsByCountryAgg) {
//     callsByCountry[_id] = count;
//   }

//   return {
//     totalCalls:    callStats[0]?.totalCalls  || 0,
//     missedCalls:   callStats[0]?.missedCalls || 0,
//     smsSent:       smsStats[0]?.smsSent      || 0,
//     smsReceived:   smsStats[0]?.smsReceived  || 0,
//     uniqueCallers: uniqueCallers.length,

//     // Donut chart data
//     incoming:  callTypeMap['Incoming']  || 0,
//     outgoing:  callTypeMap['Outgoing']  || 0,
//     missed:    callTypeMap['Missed']    || 0,
//     voicemail: callTypeMap['Voicemail'] || 0,

//     callsByHour,
//     callsByCountry,
//   };
// }

// ─── Numbers & Agents (from DB account record) ────────────────────────────────

/**
 * GET /api/integrations/justcall/numbers
 * Returns the numbers stored on the account document.
 * These were fetched live during verify and saved during finalize.
 */
export async function getNumbers(userId) {
  const account = await JustCallAccount.findOne({ userId }).lean();
  if (!account?.isConnected) {
    throw Object.assign(new Error('JustCall not connected.'), { status: 403 });
  }
  // Return selected numbers (user already chose these during setup)
  const numbers = (account.selectedNumbers || []).map((n) => ({ number: n, name: n }));
  return { numbers };
}

/**
 * GET /api/integrations/justcall/agents
 * Fetches agents from JustCall live (low-traffic endpoint, cached for 5 min by RTK).
 */
export async function getAgents(userId) {
  const { client } = await getClient(userId);
  const { data } = await client.get('/users', { params: { per_page: 100 } });
  const agents = (data?.data || []).map((u) => ({
    id:   u.id,
    name: u.name || u.email,
  }));
  return { agents };
}

// ─── Sync helpers (called by the queue worker) ────────────────────────────────

/**
 * Fetches one page of calls from JustCall and upserts into DB.
 * Returns the next pageToken (or null if done).
 */

export async function syncCallPage(userId, { pageToken, from_datetime, numberOverride = null } = {}) {
  const { client, account } = await getClient(userId);

  const params = {
    per_page:  100,
    sort:      'datetime',   // v2.1 param (was order_by in v1)
    order:     'asc',        // v2.1 param (was order_dir in v1)
  };
  if (pageToken)     params.last_call_id_fetched = pageToken;  // v2.1 cursor
  if (from_datetime) params.from_datetime = from_datetime;
  const numberToSync = numberOverride ?? account.selectedNumbers?.[0] ?? null;
  if (numberToSync) {
    params.justcall_number = numberToSync;
  }

  const { data: response } = await client.get('/calls', { params });
  const calls = response?.data || [];

  if (calls.length === 0) return { nextPageToken: null };

  const ops = calls.map((c) => {
    const callHour = c.call_date
      ? new Date(`${c.call_date} ${c.call_time}`).getHours()
      : null;

    return {
      updateOne: {
        filter: { userId, justcallId: String(c.id) },
        update: {
          $set: {
            raw:             c,
            call_sid:        c.call_sid                       || null,
            contact_name:    c.contact_name                   || null,
            contact_number:  c.contact_number                 || null,
            justcall_number: c.justcall_number                || null,
            call_type:       c.call_info?.type                || null,
            direction:       c.call_info?.direction           || null,
            status:          c.call_info?.status              || null,
            disposition:     c.call_info?.disposition         || null,
            notes:           c.call_info?.notes               || null,
            recording:       c.call_info?.recording           || null,
            duration:        c.call_duration?.total_duration  || 0,   // ← was c.duration
            ring_time:       c.call_duration?.ring_time       || 0,
            conversation_time: c.call_duration?.conversation_time || 0,
            handle_time:     c.call_duration?.handle_time     || 0,
            cost_incurred:   c.cost_incurred                  ?? null,
            callHour,
            agent_id:        c.agent_id                       || null,
            agent_name:      c.agent_name                     || null,
            is_contacted:    0, // not returned by API — handled separately by CRM matching
            created_at:      c.call_date
              ? new Date(`${c.call_date} ${c.call_time}`)
              : new Date(),
          },
        },
        upsert: true,
      },
    };
  });

  await CallLog.bulkWrite(ops, { ordered: false });

  // v2.1 cursor pagination: prefer the API's own has_more flag so we never
  // over-fetch when a page happens to land on exactly per_page records.
  // Fall back to count-based inference only if the field is absent.
  const hasMore =
    response?.has_more !== undefined
      ? Boolean(response.has_more)
      : calls.length === 100;

  const nextPageToken = hasMore ? calls[calls.length - 1].id : null;
  return { nextPageToken };
}

/**
 * Fetches one page of SMS from JustCall and upserts into DB.
 *
 * NOTE ON PAGINATION: The v2.1 /texts endpoint uses page-based pagination
 * (page + per_page), NOT cursor-based pagination. Using last_text_id_fetched
 * here causes the API to silently ignore the param and return the same first
 * page on every request, producing an infinite loop.
 *
 * `pageToken` is reused as a page NUMBER (1-indexed) for minimal interface change.
 */
export async function syncSmsPage(userId, { pageToken, from_datetime, numberOverride = null } = {}) {
  const { client, account } = await getClient(userId);

  // pageToken doubles as the current page number for SMS (1 = first page)
  const currentPage = typeof pageToken === 'number' ? pageToken : 1;

  const params = {
    per_page: 100,
    page:     currentPage,
    sort:     'datetime',
    order:    'asc',
  };
  if (from_datetime) params.from_datetime = from_datetime;
  const numberToSync = numberOverride ?? account.selectedNumbers?.[0] ?? null;
  if (numberToSync) {
    params.justcall_number = numberToSync;
  }

  const { data: response } = await client.get('/texts', { params });
  const messages = response?.data || [];

  if (messages.length === 0) return { nextPageToken: null };

  const ops = messages.map((m) => ({
    updateOne: {
      filter: { userId, justcallId: String(m.id) },
      update: {
        $set: {
          raw:             m,
          contact_name:    m.contact_name                   || null,
          contact_number:  m.contact_number                 || null,
          justcall_number: m.justcall_number                || null,
          type:            m.sms_info?.is_mms === 'yes' ? 'mms' : 'sms',
          direction:       m.direction                      || null,
          status:          m.delivery_status                || null,
          message_body:    m.sms_info?.body                 || null,
          cost_incurred:   m.cost_incurred                  ?? null,
          agent_id:        m.agent_id                       || null,
          agent_name:      m.agent_name                     || null,
          is_contacted:    0,
          created_at:      m.sms_date
            ? new Date(`${m.sms_date} ${m.sms_time}`)
            : new Date(),
        },
      },
      upsert: true,
    },
  }));
  await SmsLog.bulkWrite(ops, { ordered: false });

  // Prefer the API's own has_more flag; fall back to count-based inference.
  const hasMore =
    response?.has_more !== undefined
      ? Boolean(response.has_more)
      : messages.length === 100;

  // Return the next page number as the token, or null if done.
  const nextPageToken = hasMore ? currentPage + 1 : null;
  return { nextPageToken };
}

/**
 * Updates the sync cursor on the account document after a successful page sync.
 */
export async function updateSyncCursor(userId, { callCursor, smsCursor } = {}) {
  const update = { lastSyncedAt: new Date(), syncStatus: 'idle', syncError: null };
  if (callCursor !== undefined) update.callSyncCursor = callCursor;
  if (smsCursor  !== undefined) update.smsSyncCursor  = smsCursor;
  await JustCallAccount.findOneAndUpdate({ userId }, { $set: update });
}

export async function setSyncStatus(userId, status, error = null) {
  await JustCallAccount.findOneAndUpdate(
    { userId },
    { $set: { syncStatus: status, syncError: error } }
  );
}


// ─── Outbound Actions ─────────────────────────────────────────────────────────
 
// Simple E.164 guard used by both outbound helpers.
function assertE164(number, field = 'number') {
  if (!number || !/^\+[1-9]\d{7,14}$/.test(number.trim())) {
    throw Object.assign(
      new Error(`'${field}' must be a valid E.164 phone number (e.g. +15550001234).`),
      { status: 400 }
    );
  }
}

/**
 * POST /api/integrations/justcall/call
 * Initiates an outbound call via JustCall v1 and immediately upserts
 * a provisional CallLog record so the UI reflects the action straight away.
 *
 * JustCall v1 endpoint: POST /calls/new
 * Body: { to, from, agent_id? }
 * Returns: { status, data: { id, call_sid, to, from, status, agent_id } }
 */
export async function initiateCall(userId, { to, from, agent_id } = {}) {
  assertE164(to,   'to');
  assertE164(from, 'from');

  // if (!agent_id) {
  //   throw Object.assign(new Error("'agent_id' is required to initiate a call."), { status: 400 });
  // }
 
  // /calls/new lives on v1, not v2.1
  const { client } = await getClient(userId, 'v1');
 
  const body = {
    contact_number:  to.trim(),
    justcall_number: from.trim(),
  };

  console.log(body);
 
  let response;
  try {
    const { data } = await client.post('/calls/new', body);
    response = data;
  } catch (err) {
    console.log("[JustCall] Error :", err.response);
    const status  = err.response?.status;
    const message = err.response?.data?.message || err.response?.data?.error || 'JustCall rejected the call request.';
    throw Object.assign(new Error(message), { status: status || 502 });
  }
 
  // JustCall v1 wraps the result under data.data
  const callData = response?.data || response || {};
  const justcallId = callData.id ? String(callData.id) : `out-${Date.now()}`;
 
  // Immediately upsert a provisional record so it appears in the call log
  // without waiting for the next sync cycle.
  await CallLog.updateOne(
    { userId, justcallId },
    {
      $set: {
        call_sid:        callData.call_sid        || null,
        contact_number:  to.trim(),
        justcall_number: from.trim(),
        call_type:       'Outgoing',
        direction:       'outbound',
        status:          callData.status          || 'queued',
        agent_id:        agent_id != null ? Number(agent_id) : (callData.agent_id || null),
        duration:        0,
        is_contacted:    0,
        created_at:      new Date(),
      },
    },
    { upsert: true }
  );
 
  return {
    call_sid: callData.call_sid || null,
    status:   callData.status   || 'queued',
    message:  'Call initiated successfully.',
  };
}
 
/**
 * POST /api/integrations/justcall/sms/send
 * Sends an outbound SMS (or MMS) via JustCall v1 and immediately upserts
 * a provisional SmsLog record so the UI reflects the action straight away.
 *
 * JustCall v1 endpoint: POST /texts/new
 * Body: { to, from, body, media_url? }
 * Returns: { status, data: { id, to, from, body, delivery_status } }
 */
export async function sendSms(userId, { to, from, message, media_url } = {}) {
  assertE164(to,   'to');
  assertE164(from, 'from');
 
  if (!message || !message.trim()) {
    throw Object.assign(new Error("'message' cannot be empty."), { status: 400 });
  }
  if (message.trim().length > 1600) {
    throw Object.assign(new Error("'message' exceeds the 1600-character limit."), { status: 400 });
  }
 
  // /texts/new lives on v1, not v2.1
  const { client } = await getClient(userId, 'v1');
 
  const body = { 
    contact_number: to.trim(), 
    justcall_number: from.trim(), 
    body: message.trim() 
  };
  if (media_url) body.media_url = media_url;
 
  let response;
  try {
    const { data } = await client.post('/texts/new', body);
    response = data;
  } catch (err) {
    const status  = err.response?.status;
    const message = err.response?.data?.message || err.response?.data?.error || 'JustCall rejected the SMS request.';
    console.log("[JustCall] Error :", err);
    throw Object.assign(new Error(message), { status: status || 502 });
  }
 
  const smsData    = response?.data || response || {};
  const justcallId = smsData.id ? String(smsData.id) : `out-sms-${Date.now()}`;
  const isMms      = Boolean(media_url);
 
  // Immediately upsert a provisional record so it appears in the SMS log.
  await SmsLog.updateOne(
    { userId, justcallId },
    {
      $set: {
        contact_number:  to.trim(),
        justcall_number: from.trim(),
        type:            isMms ? 'mms' : 'sms',
        direction:       'outbound',
        status:          smsData.delivery_status || smsData.status || 'queued',
        message_body:    message.trim(),
        is_contacted:    0,
        created_at:      new Date(),
      },
    },
    { upsert: true }
  );
 
  return {
    message_sid: smsData.id     || null,
    status:      smsData.delivery_status || smsData.status || 'queued',
    message:     'SMS sent successfully.',
  };
}