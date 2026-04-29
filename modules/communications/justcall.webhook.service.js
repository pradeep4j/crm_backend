import mongoose from 'mongoose';
import { CallLog } from './communications.model.js';
import { FanProfile } from '../../models/fanProfile.js';

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * Keywords that indicate an SMS opt-out request.
 * JustCall / CTIA standards.
 */
const SMS_OPT_OUT_KEYWORDS = new Set([
  'stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit', 'optout', 'opt-out', 'opt out'
]);

const SMS_OPT_IN_KEYWORDS = new Set([
  'start', 'yes', 'unstop', 'optin', 'opt-in', 'opt in'
]);

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Normalise a JustCall call payload into a CallLog-compatible document.
 * Works for both v2 and v2.1 payloads — fields that don't exist will
 * simply be undefined and Mongoose will use the schema default.
 */
function mapCallPayloadToLog(userId, data = {}) {
  // Safely extract nested objects (JustCall sends these in the webhook)
  const callInfo = data.call_info || {};
  const callDuration = data.call_duration || {};

  return {
    userId,
    // Keep it explicitly null if it's missing during call.initiated
    justcallId:        data.id || data.call_id || null, 
    call_sid:          data.call_sid || null,

    contact_name:      data.contact_name || null,
    contact_number:    data.contact_number || null,
    justcall_number:   data.justcall_number || null,

    // Map from the nested call_info object
    call_type:         callInfo.type || data.call_type || null,
    direction:         callInfo.direction || data.direction || null,
    status:            callInfo.status || data.status || null,
    disposition:       callInfo.disposition || data.disposition || null,
    notes:             callInfo.notes || data.notes || null,
    recording:         callInfo.recording || data.recording_url || data.recording || null,

    // Map from the nested call_duration object
    duration:          Number(callDuration.total_duration || data.duration || 0),
    ring_time:         Number(callDuration.ring_time || data.ring_time || 0),
    conversation_time: Number(callDuration.conversation_time || 0),
    handle_time:       Number(callDuration.handle_time || 0),

    locations:         Array.isArray(data.locations) ? data.locations : [],
    cost_incurred:     data.cost_incurred != null ? Number(data.cost_incurred) : null,

    callHour: data.created_at
      ? new Date(data.created_at).getUTCHours()
      : null,

    agent_id:   data.agent_id != null ? Number(data.agent_id) : null,
    agent_name: data.agent_name || null,

    is_contacted: 0,
    contactRef:   null,

    raw:        data,
    
    // Fallback to the call_date/call_time fields if created_at is missing
    created_at: data.created_at 
      ? new Date(data.created_at) 
      : (data.call_date && data.call_time 
          ? new Date(`${data.call_date}T${data.call_time}Z`) 
          : new Date()),
  };
}

/**
 * Upsert a CallLog record.
 * Uses justcallId as the idempotency key so duplicate webhook deliveries
 * are safe. Returns { doc, created }.
 */
async function upsertCallLog(userId, data = {}) {
  const justcallId = String(data.call_sid ?? '');
  if (!justcallId) throw new Error('Payload missing call id');

  const patch = mapCallPayloadToLog(userId, data);

  const doc = await CallLog.findOneAndUpdate(
    { userId, justcallId },
    { $set: patch },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  const created = doc.createdAt.getTime() === doc.updatedAt.getTime();
  return { doc, created };
}

/**
 * Attempt to link a CallLog to a FanProfile row via contact_number.
 * Silently skips if no match — linking is best-effort.
 */
async function linkCallLogToFan(organizationId, callLog) {
  if (!callLog.contact_number) return;

  try {
    const fan = await FanProfile.findOne({
      organizationId,
      $or: [
        { phone: callLog.contact_number },
        { phones: callLog.contact_number }
      ],
      deletedAt: null
    }).select('_id status');

    if (!fan) return;

    await CallLog.updateOne(
      { _id: callLog._id },
      { $set: { is_contacted: 1 } }
    );
  } catch (err) {
    // Non-fatal — log and move on
    console.warn('[JustCallWebhook] linkCallLogToFan failed:', err.message);
  }
}

/**
 * Advance a FanProfile's CRM status based on call outcome.
 * Only moves the status forward in the funnel — never rewinds a converted fan.
 */
const STATUS_WEIGHT = {
  new_lead:            0,
  waitlisted:          1,
  imported:            1,
  attempted_contact:   2,
  contacted:           3,
  in_communication:    4,
  nurturing:           5,
  follow_up_scheduled: 5,
  interested:          6,
  payment_pending:     7,
  booked:              8,
  booked_from_migration: 8,
  attended:            9,
  no_show:             9,
  refund_requested:    9,
  not_interested:     10,
  unqualified:        10,
  do_not_contact:     10,
};

async function advanceFanStatus(organizationId, contactNumber, newStatus) {
  if (!contactNumber || !organizationId) return;

  const fan = await FanProfile.findOne({
    organizationId,
    $or: [{ phone: contactNumber }, { phones: contactNumber }],
    deletedAt: null
  });

  if (!fan) return;

  const currentWeight = STATUS_WEIGHT[fan.status] ?? 0;
  const newWeight     = STATUS_WEIGHT[newStatus]  ?? 0;

  // Never overwrite a higher-funnel status with a lower one
  if (newWeight <= currentWeight) return;

  fan.status = newStatus;
  await fan.save();
}

// ─── Call Event Handlers ──────────────────────────────────────────────────────

/**
 * call.completed
 * Full final record — upsert with all fields and set status → "contacted".
 */
export async function handleCallCompleted({ userId, organizationId, data }) {
  const { doc } = await upsertCallLog(userId, data);
  await linkCallLogToFan(organizationId, doc);
  await advanceFanStatus(organizationId, doc.contact_number, 'contacted');
  return { event: 'call.completed', callLogId: doc._id };
}

/**
 * call.answered
 * Inbound call was picked up — mark as in_communication.
 */
export async function handleCallAnswered({ userId, organizationId, data }) {
  const { doc } = await upsertCallLog(userId, data);
  await linkCallLogToFan(organizationId, doc);

  if (doc.direction === 'inbound') {
    await advanceFanStatus(organizationId, doc.contact_number, 'in_communication');
  }

  return { event: 'call.answered', callLogId: doc._id };
}

/**
 * call.initiated
 * Outbound call started — create an early record, status → "attempted_contact".
 */
export async function handleCallInitiated({ userId, organizationId, data }) {
  const { doc } = await upsertCallLog(userId, data);
  await advanceFanStatus(organizationId, doc.contact_number, 'attempted_contact');
  return { event: 'call.initiated', callLogId: doc._id };
}

/**
 * call.ringing  (new_incoming_call)
 * Create a placeholder log so we have a record even if the call is missed.
 */
export async function handleCallRinging({ userId, organizationId, data }) {
  const { doc } = await upsertCallLog(userId, data);
  return { event: 'call.ringing', callLogId: doc._id };
}

/**
 * call.updated
 * Partial update — just re-upsert with whatever fields arrived.
 */
export async function handleCallUpdated({ userId, organizationId, data }) {
  const { doc } = await upsertCallLog(userId, data);
  return { event: 'call.updated', callLogId: doc._id };
}

/**
 * call.missed
 * No voicemail. Bump status only if it has never been contacted before.
 */
export async function handleCallMissed({ userId, organizationId, data }) {
  const { doc } = await upsertCallLog(userId, data);
  await advanceFanStatus(organizationId, doc.contact_number, 'attempted_contact');
  return { event: 'call.missed', callLogId: doc._id };
}

/**
 * call.voicemail
 * Missed call with voicemail — store recording URL, set status → "attempted_contact".
 */
export async function handleCallVoicemail({ userId, organizationId, data }) {
  const { doc } = await upsertCallLog(userId, data);
  await advanceFanStatus(organizationId, doc.contact_number, 'attempted_contact');
  return { event: 'call.voicemail', callLogId: doc._id, hasRecording: !!doc.recording };
}

/**
 * queue.entered
 * Informational — create/update log, no status change.
 */
export async function handleQueueEntered({ userId, organizationId, data }) {
  const { doc } = await upsertCallLog(userId, data);
  return { event: 'queue.entered', callLogId: doc._id };
}

/**
 * queue.exited
 * Informational — update log only.
 */
export async function handleQueueExited({ userId, organizationId, data }) {
  const { doc } = await upsertCallLog(userId, data);
  return { event: 'queue.exited', callLogId: doc._id };
}

/**
 * call.ai_report
 * Patch the existing CallLog with AI-generated notes/disposition.
 * The call record should already exist from call.completed.
 */
export async function handleCallAIReport({ userId, organizationId, data }) {
  const justcallId = String(data.id ?? data.call_id ?? '');
  if (!justcallId) throw new Error('AI report payload missing call id');

  const aiFields = {};
  if (data.summary)     aiFields.notes       = data.summary;
  if (data.disposition) aiFields.disposition  = data.disposition;
  if (data.sentiment)   aiFields['raw.ai_sentiment'] = data.sentiment;

  const doc = await CallLog.findOneAndUpdate(
    { userId, justcallId },
    { $set: aiFields },
    { new: true }
  );

  return { event: 'call.ai_report', callLogId: doc?._id ?? null };
}

/**
 * call.ai_voice_agent
 * Store Voice Agent outcome + any collected data fields in the log.
 */
export async function handleAIVoiceAgent({ userId, organizationId, data }) {
  const justcallId = String(data.id ?? data.call_id ?? '');
  if (!justcallId) throw new Error('AI Voice Agent payload missing call id');

  const agentFields = {
    'raw.ai_voice_agent': data,
  };

  if (data.disposition) agentFields.disposition = data.disposition;
  if (data.notes)       agentFields.notes        = data.notes;

  const doc = await CallLog.findOneAndUpdate(
    { userId, justcallId },
    { $set: agentFields },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  return { event: 'call.ai_voice_agent', callLogId: doc._id };
}

// ─── SMS Handler ──────────────────────────────────────────────────────────────

/**
 * Handles an inbound SMS event.
 *
 * - Detects opt-out / opt-in keywords and updates FanProfile.consent.smsOptIn
 * - Appends an audit note to the fan record so there's a paper trail
 *
 * Returns { action: 'opt_out' | 'opt_in' | 'none', fanId }
 */
export async function handleSmsInbound({ userId, organizationId, data }) {
  const contactNumber = data.contact_number ?? data.from ?? null;
  const rawBody       = (data.message_body ?? data.body ?? '').trim();
  const normalised    = rawBody.toLowerCase();

  console.log('[SMS Webhook] Received :', userId, organizationId, contactNumber);

  const result = {
    action:   'none',
    fanId:    null,
    keyword:  normalised,
  };

  const isOptOut = SMS_OPT_OUT_KEYWORDS.has(normalised);
  const isOptIn  = !isOptOut && SMS_OPT_IN_KEYWORDS.has(normalised);

  if (!isOptOut && !isOptIn) return result;

  if (!contactNumber) {
    console.warn('[JustCallWebhook] SMS opt-out detected but no contact_number in payload');
    return result;
  }

  // Find all fan profiles across org that match this number
  const fans = await FanProfile.find({
    organizationId,
    $or: [{ phone: contactNumber }, { phones: contactNumber }],
    deletedAt: null
  });

  if (!fans.length) {
    console.info(
      `[JustCallWebhook] SMS ${isOptOut ? 'opt-out' : 'opt-in'} received from unknown number:`,
      contactNumber
    );
    return result;
  }

  const action     = isOptOut ? 'opt_out' : 'opt_in';
  const smsOptIn   = !isOptOut;
  const noteText   = isOptOut
    ? `SMS opt-out received via STOP keyword ("${rawBody}") from ${contactNumber}.`
    : `SMS opt-in received via START keyword ("${rawBody}") from ${contactNumber}.`;

  const bulkOps = fans.map(fan => ({
    updateOne: {
      filter: { _id: fan._id },
      update: {
        $set: {
          'consent.smsOptIn':   smsOptIn,
          'consent.consentedAt': new Date(),
          // If opting out, also freeze status to do_not_contact if they aren't converted
          // ...(isOptOut && STATUS_WEIGHT[fan.status] < STATUS_WEIGHT['booked']
          //   ? { status: 'do_not_contact' }
          //   : {})
        },
        $push: {
          notes: {
            content:   noteText,
            createdAt: new Date()
          }
        }
      }
    }
  }));

  await FanProfile.bulkWrite(bulkOps);

  console.info(
    `[JustCallWebhook] SMS ${action}: updated ${fans.length} fan profile(s) for number ${contactNumber}`
  );

  result.action = action;
  result.fanId  = fans.map(f => f._id);
  return result;
}