/**
 * modules/communications/handlers/normalization.handlers.js
 *
 * Handler logic for normalizing raw communications logs into Master collections.
 * Delegated from the shared communicationsNormalization.worker.js
 */

import { CallLog, SmsLog } from '../communications.model.js';
import { TwilioCallLog, TwilioMessageLog } from '../models/twilio.model.js';
import { MasterCall } from '../../../models/MasterCalls.model.js';
import { MasterSms } from '../../../models/MasterSms.model.js';
import { SyncNormalizationCursor } from '../../../models/SyncNormalizationCursor.model.js';
import { enqueueEnrichmentBatchesFromMaster } from '../../../queues/phoneEnrichment.queue.js';

// ─── Phone normalization helper ────────────────────────────────────────────────

/**
 * Normalize phone number to E.164 format.
 * Handles both "+61..." and "61..." formats.
 *
 * @param {string} number
 * @returns {string | null}
 */
function normalizeToE164(number) {
  if (!number) return null;
  const num = String(number).trim();

  try {
    // Try standard E.164 format first
    if (num.startsWith('+')) {
      return num; // Already E.164, just return
    }

    // Try adding + prefix for parsing
    if (/^\d{10,15}$/.test(num)) {
      return '+' + num;
    }

    return null;
  } catch (err) {
    return null;
  }
}

// ─── JustCall Normalization ───────────────────────────────────────────────────

/**
 * Normalize a single JustCall CallLog into MasterCall schema.
 *
 * @param {Object} callLog  — raw CallLog document
 * @returns {Object}        — normalized record for MasterCall
 */
function normalizeJustCallCall(callLog) {
  const contactNumber = normalizeToE164(callLog.contact_number) || callLog.contact_number;

  return {
    provider: 'justcall',
    providerCallId: callLog.justcallId,
    sourceLogs: [
      {
        source: 'CallLogs',
        _id: callLog._id,
      },
    ],
    direction: callLog.direction || 'inbound',
    fromNumber: normalizeToE164(callLog.justcall_number) || callLog.justcall_number,
    toNumber: normalizeToE164(callLog.contact_number) || callLog.contact_number,
    contactNumber,
    duration: callLog.duration || 0,
    ringTime: callLog.ring_time || 0,
    conversationTime: callLog.conversation_time || 0,
    handleTime: callLog.handle_time || 0,
    disposition: callLog.disposition || null,
    status: callLog.status === 'missed' ? 'missed' : 'completed',
    recordingUrl: callLog.recording || null,
    cost: callLog.cost_incurred || 0,
    agentId: callLog.agent_id?.toString() || null,
    agentName: callLog.agent_name || null,
    startTime: new Date(callLog.created_at),
    endTime: callLog.created_at && callLog.duration ? new Date(new Date(callLog.created_at).getTime() + callLog.duration * 1000) : null,
    enrichmentStatus: 'pending',
    notes: callLog.notes || null,
  };
}

/**
 * Normalize a single JustCall SmsLog into MasterSms schema.
 *
 * @param {Object} smsLog  — raw SmsLog document
 * @returns {Object}       — normalized record for MasterSms
 */
function normalizeJustCallSms(smsLog) {
  const contactNumber = normalizeToE164(smsLog.contact_number) || smsLog.contact_number;

  return {
    provider: 'justcall',
    providerMessageId: smsLog.justcallId,
    sourceLogs: [
      {
        source: 'SmsLogs',
        _id: smsLog._id,
      },
    ],
    direction: smsLog.direction || 'inbound',
    fromNumber: normalizeToE164(smsLog.justcall_number) || smsLog.justcall_number,
    toNumber: normalizeToE164(smsLog.contact_number) || smsLog.contact_number,
    contactNumber,
    messageBody: smsLog.message_body || null,
    messageType: smsLog.type || 'sms',
    mediaUrls: [],
    deliveryStatus: smsLog.status === 'failed' ? 'failed' : 'delivered',
    agentId: smsLog.agent_id?.toString() || null,
    agentName: smsLog.agent_name || null,
    sentAt: new Date(smsLog.created_at),
    enrichmentStatus: 'pending',
    notes: null,
  };
}

// ─── Twilio Normalization ─────────────────────────────────────────────────────

/**
 * Normalize a single Twilio CallLog into MasterCall schema.
 */
function normalizeTwilioCall(callLog) {
  // FIX: mapped remoteNumber -> contact_number
  const contactNumber = normalizeToE164(callLog.contact_number) || callLog.contact_number;

  return {
    provider: 'twilio',
    providerCallId: callLog.callSid,
    sourceLogs: [
      {
        source: 'TwilioLogs',
        _id: callLog._id,
      },
    ],
    direction: callLog.direction || 'inbound',
    
    // FIX: mapped localNumber -> twilio_number
    fromNumber: normalizeToE164(callLog.twilio_number) || callLog.twilio_number,
    toNumber: normalizeToE164(callLog.contact_number) || callLog.contact_number,
    contactNumber,
    duration: callLog.duration || 0,
    ringTime: 0,
    conversationTime: callLog.duration || 0,
    handleTime: 0,
    disposition: null,
    
    // FIX: mapped callStatus -> status
    status: callLog.status === 'completed' ? 'completed' : callLog.status || 'failed',
    
    // FIX: mapped recordingUrl -> recording_url
    recordingUrl: callLog.recording_url || null,
    cost: callLog.price || 0,
    agentId: null,
    agentName: null,
    
    // FIX: mapped dateCreated -> created_at
    startTime: new Date(callLog.created_at),
    
    // FIX: derived endTime from duration (matches your JustCall logic)
    endTime: callLog.created_at && callLog.duration 
      ? new Date(new Date(callLog.created_at).getTime() + callLog.duration * 1000) 
      : null,
    enrichmentStatus: 'pending',
    notes: null,
  };
}

/**
 * Normalize a single Twilio MessageLog into MasterSms schema.
 */
function normalizeTwilioSms(messageLog) {
  // FIX: mapped remoteNumber -> contact_number
  const contactNumber = normalizeToE164(messageLog.contact_number) || messageLog.contact_number;

  return {
    provider: 'twilio',
    providerMessageId: messageLog.messageSid,
    sourceLogs: [
      {
        source: 'TwilioLogs',
        _id: messageLog._id,
      },
    ],
    direction: messageLog.direction?.includes('outbound')
      ? 'outbound'
      : 'inbound',
    
    messageBody: messageLog.messageBody,
    fromNumber: messageLog.fromNumber,
    toNumber: messageLog.toNumber,
    contactNumber: messageLog.contactNumber,
    deliveryStatus: messageLog.deliveryStatus,
    
    // FIX: mapped type -> type from DB
    messageType: messageLog.type || 'sms',
    
    // FIX: mapped media_urls
    mediaUrls: messageLog.media_urls || [],
    agentId: null,
    agentName: null,
    
    // FIX: mapped dateCreated -> created_at
    sentAt: new Date(messageLog.created_at),
    enrichmentStatus: 'pending',
    notes: null,
  };
}

// ─── Main Normalization Handlers ──────────────────────────────────────────────

/**
 * Main handler for JustCall normalization.
 */
export async function handleJustCallNormalization(job) {
  const { userId, organizationId, callLogIds, smsLogIds } = job.data;

  let callsNormalized = 0;
  let smsNormalized = 0;

  try {
    // ─── Process Calls ────────────────────────────────────────────
    if (callLogIds && callLogIds.length > 0) {
      console.log(`[JustCall Normalization] Processing ${callLogIds.length} calls — user ${userId}`);

      const rawCalls = await CallLog.find({ _id: { $in: callLogIds } }).lean();

      const masterCallWrites = rawCalls.map((callLog) => ({
        updateOne: {
          filter: {
            userId,
            provider: 'justcall',
            providerCallId: callLog.justcallId,
          },
          update: {
            $set: {
              ...normalizeJustCallCall(callLog),
              userId,
              organizationId,
            },
          },
          upsert: true,
        },
      }));

      if (masterCallWrites.length > 0) {
        const result = await MasterCall.bulkWrite(masterCallWrites, { ordered: false });
        callsNormalized = result.upsertedCount + result.modifiedCount;
        console.log(`[JustCall Normalization] ${callsNormalized} calls normalized`);
      }
    }

    // ─── Process SMS ──────────────────────────────────────────────
    if (smsLogIds && smsLogIds.length > 0) {
      console.log(`[JustCall Normalization] Processing ${smsLogIds.length} SMS — user ${userId}`);

      const rawSms = await SmsLog.find({ _id: { $in: smsLogIds } }).lean();

      const masterSmsWrites = rawSms.map((smsLog) => ({
        updateOne: {
          filter: {
            userId,
            provider: 'justcall',
            providerMessageId: smsLog.justcallId,
          },
          update: {
            $set: {
              ...normalizeJustCallSms(smsLog),
              userId,
              organizationId,
            },
          },
          upsert: true,
        },
      }));

      if (masterSmsWrites.length > 0) {
        const result = await MasterSms.bulkWrite(masterSmsWrites, { ordered: false });
        smsNormalized = result.upsertedCount + result.modifiedCount;
        console.log(`[JustCall Normalization] ${smsNormalized} SMS normalized`);
      }
    }

    // ─── Update Cursor ────────────────────────────────────────────
    await SyncNormalizationCursor.updateOne(
      { userId, provider: 'justcall' },
      {
        $set: {
          lastNormalizedCallLogId: callLogIds?.[callLogIds.length - 1] || undefined,
          lastNormalizedSmsLogId: smsLogIds?.[smsLogIds.length - 1] || undefined,
          lastCursorUpdateAt: new Date(),
        },
        $inc: {
          callsNormalizedCount: callsNormalized,
          smsNormalizedCount: smsNormalized,
        },
      },
      { upsert: true }
    );

    // ─── Dispatch Enrichment Jobs ─────────────────────────────────
    console.log(`[JustCall Normalization] Dispatching enrichment for normalized records`);
    const masterCallIds = (
      await MasterCall.find({ userId, provider: 'justcall', enrichmentStatus: 'pending' }, { _id: 1 }).lean()
    ).map((doc) => doc._id.toString());

    const masterSmsIds = (
      await MasterSms.find({ userId, provider: 'justcall', enrichmentStatus: 'pending' }, { _id: 1 }).lean()
    ).map((doc) => doc._id.toString());

    await enqueueEnrichmentBatchesFromMaster(userId, organizationId, masterCallIds, masterSmsIds);

    console.log(
      `[JustCall Normalization] Normalization complete — user ${userId} | calls: ${callsNormalized} | sms: ${smsNormalized}`
    );

    return { callsNormalized, smsNormalized, masterCallIds, masterSmsIds };
  } catch (err) {
    console.error(`[JustCall Normalization] Error — user ${userId}:`, err);
    await SyncNormalizationCursor.updateOne(
      { userId, provider: 'justcall' },
      {
        $set: {
          lastError: {
            message: err.message,
            timestamp: new Date(),
          },
        },
      },
      { upsert: true }
    );
    throw err;
  }
}

/**
 * Main handler for Twilio normalization.
 */
export async function handleTwilioNormalization(job) {
  const { userId, organizationId, callLogIds, smsLogIds } = job.data;

  let callsNormalized = 0;
  let smsNormalized = 0;

  try {
    // ─── Process Calls ────────────────────────────────────────────
    if (callLogIds && callLogIds.length > 0) {
      console.log(`[Twilio Normalization] Processing ${callLogIds.length} calls — user ${userId}`);

      const rawCalls = await TwilioCallLog.find({ _id: { $in: callLogIds } }).lean();

      const masterCallWrites = rawCalls.map((callLog) => ({
        updateOne: {
          filter: {
            userId,
            provider: 'twilio',
            providerCallId: callLog.callSid,
          },
          update: {
            $set: {
              ...normalizeTwilioCall(callLog),
              userId,
              organizationId,
            },
          },
          upsert: true,
        },
      }));

      if (masterCallWrites.length > 0) {
        const result = await MasterCall.bulkWrite(masterCallWrites, { ordered: false });
        callsNormalized = result.upsertedCount + result.modifiedCount;
        console.log(`[Twilio Normalization] ${callsNormalized} calls normalized`);
      }
    }

    // ─── Process SMS ──────────────────────────────────────────────
    if (smsLogIds && smsLogIds.length > 0) {
      console.log(`[Twilio Normalization] Processing ${smsLogIds.length} SMS — user ${userId}`);

      const rawSms = await TwilioMessageLog.find({ _id: { $in: smsLogIds } }).lean();

      const masterSmsWrites = rawSms.map((messageLog) => ({
        updateOne: {
          filter: {
            userId,
            provider: 'twilio',
            providerMessageId: messageLog.messageSid,
          },
          update: {
            $set: {
              ...normalizeTwilioSms(messageLog),
              userId,
              organizationId,
            },
          },
          upsert: true,
        },
      }));

      if (masterSmsWrites.length > 0) {
        const result = await MasterSms.bulkWrite(masterSmsWrites, { ordered: false });
        smsNormalized = result.upsertedCount + result.modifiedCount;
        console.log(`[Twilio Normalization] ${smsNormalized} SMS normalized`);
      }
    }

    // ─── Update Cursor ────────────────────────────────────────────
    await SyncNormalizationCursor.updateOne(
      { userId, provider: 'twilio' },
      {
        $set: {
          lastNormalizedCallLogId: callLogIds?.[callLogIds.length - 1] || undefined,
          lastNormalizedSmsLogId: smsLogIds?.[smsLogIds.length - 1] || undefined,
          lastCursorUpdateAt: new Date(),
        },
        $inc: {
          callsNormalizedCount: callsNormalized,
          smsNormalizedCount: smsNormalized,
        },
      },
      { upsert: true }
    );

    // ─── Dispatch Enrichment Jobs ─────────────────────────────────
    console.log(`[Twilio Normalization] Dispatching enrichment for normalized records`);
    const masterCallIds = (
      await MasterCall.find({ userId, provider: 'twilio', enrichmentStatus: 'pending' }, { _id: 1 }).lean()
    ).map((doc) => doc._id.toString());

    const masterSmsIds = (
      await MasterSms.find({ userId, provider: 'twilio', enrichmentStatus: 'pending' }, { _id: 1 }).lean()
    ).map((doc) => doc._id.toString());

    await enqueueEnrichmentBatchesFromMaster(userId, organizationId, masterCallIds, masterSmsIds);

    console.log(
      `[Twilio Normalization] Normalization complete — user ${userId} | calls: ${callsNormalized} | sms: ${smsNormalized}`
    );

    return { callsNormalized, smsNormalized, masterCallIds, masterSmsIds };
  } catch (err) {
    console.error(`[Twilio Normalization] Error — user ${userId}:`, err);
    await SyncNormalizationCursor.updateOne(
      { userId, provider: 'twilio' },
      {
        $set: {
          lastError: {
            message: err.message,
            timestamp: new Date(),
          },
        },
      },
      { upsert: true }
    );
    throw err;
  }
}
