import mongoose from 'mongoose';

const { Schema, model } = mongoose;

// ─── JustCall Account (per-tenant credentials + sync state) ──────────────────

const justCallAccountSchema = new Schema(
  {
    // Which tenant / user owns this integration
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },

    // Organization this account belongs to (needed for enrichment jobs)
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },

    // Encrypted at rest — use a service-level encrypt/decrypt util
    apiKeyEncrypted:    { type: String, required: true },
    apiSecretEncrypted: { type: String, required: true },

    // Basic account info returned by JustCall on first verify
    accountName:  { type: String, default: null },
    accountEmail: { type: String, default: null },

    // Numbers the user explicitly selected during onboarding
    selectedNumbers: [{ type: String }],

    // Sync state
    isConnected:    { type: Boolean, default: false },
    lastSyncedAt:   { type: Date,    default: null },
    syncStatus:     { type: String,  enum: ['idle', 'syncing', 'error'], default: 'idle' },
    syncError:      { type: String,  default: null },

    // Cursor for incremental sync (ISO datetime of last fetched record)
    callSyncCursor: { type: String, default: null },
    smsSyncCursor:  { type: String, default: null },
  },
  { timestamps: true }
);

export const JustCallAccount = model('JustCallAccount', justCallAccountSchema);

// ─── Call Logs ────────────────────────────────────────────────────────────────

const callLogSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },

    justcallId:      { type: String, required: true },
    call_sid:        { type: String, default: null },        // ← new

    contact_name:    { type: String, default: null },
    contact_number:  { type: String, default: null, index: true },
    justcall_number: { type: String, default: null, index: true },

    call_type:  { type: String, index: true },
    direction:  { type: String, index: true },

    // Duration breakdown — all in seconds
    duration:          { type: Number, default: 0 },   // total_duration
    ring_time:         { type: Number, default: 0 },   // ← new
    conversation_time: { type: Number, default: 0 },   // ← new
    handle_time:       { type: Number, default: 0 },   // ← new
    locations: [ String ],
    location_source: { type: String, default: null, index: true },

    status:      { type: String, default: null },
    disposition: { type: String, default: null },       // ← new
    notes:       { type: String, default: null },       // ← new
    recording:   { type: String, default: null },       // ← new (presigned URL)

    cost_incurred: { type: Number, default: null },     // ← new

    // country removed — not returned by v2.1 API
    callHour:   { type: Number, default: null },

    agent_id:   { type: Number, default: null, index: true },
    agent_name: { type: String, default: null },

    is_contacted: { type: Number, enum: [0, 1], default: 0, index: true },
    contactRef:   { type: Schema.Types.ObjectId, ref: 'Contact', default: null },

    raw:        { type: Schema.Types.Mixed, default: null, select: false },
    created_at: { type: Date, index: true },
  },
  { timestamps: true }
);

callLogSchema.index({ userId: 1, created_at: -1 });
callLogSchema.index({ userId: 1, call_type: 1, created_at: -1 });
callLogSchema.index({ userId: 1, justcallId: 1 }, { unique: true });

export const CallLog = model('CallLog', callLogSchema);

// ─── SMS Logs ─────────────────────────────────────────────────────────────────

const smsLogSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },

    justcallId: { type: String, required: true },

    contact_name:    { type: String, default: null },
    contact_number:  { type: String, default: null, index: true },
    justcall_number: { type: String, default: null, index: true },

    // 'sms' | 'mms'
    type:      { type: String, default: 'sms' },
    direction: { type: String, index: true }, // 'inbound' | 'outbound'
    status:    { type: String, default: null },

    message_body: { type: String, default: null },

    agent_id:   { type: Number, default: null, index: true },
    agent_name: { type: String, default: null },

    is_contacted: { type: Number, enum: [0, 1], default: 0, index: true },
    contactRef:   { type: Schema.Types.ObjectId, ref: 'Contact', default: null },
    locations: [ String ],
    location_source: { type: String, default: null, index: true },

    raw: { type: Schema.Types.Mixed, default: null, select: false },

    created_at: { type: Date, index: true },
  },
  { timestamps: true }
);

smsLogSchema.index({ userId: 1, created_at: -1 });
smsLogSchema.index({ userId: 1, justcallId: 1 }, { unique: true });

export const SmsLog = model('SmsLog', smsLogSchema);
