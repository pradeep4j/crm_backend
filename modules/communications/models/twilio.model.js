/**
 * twilio.model.js
 *
 * Native records for the Twilio integration.
 * Mirrors the JustCall model structure so sync workers and service
 * logic stay consistent across both integrations.
 */

import mongoose from 'mongoose';

const { Schema, model } = mongoose;

// ─── Twilio Account (per-tenant credentials + sync state) ─────────────────────

const twilioAccountSchema = new Schema(
  {
    userId: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
      unique:   true,
      index:    true,
    },

    organizationId: {
      type:     Schema.Types.ObjectId,
      ref:      'Organization',
      required: true,
      index:    true,
    },

    // Encrypted at rest (same AES util used for JustCall)
    accountSidEncrypted:  { type: String, required: true },
    authTokenEncrypted:   { type: String, required: true },
    // API Key / Secret are optional but recommended for scoped access
    apiKeyEncrypted:      { type: String, default: null },
    apiSecretEncrypted:   { type: String, default: null },

    // Friendly info returned by Twilio on first verify
    accountName:   { type: String, default: null },
    accountStatus: { type: String, default: null }, // 'active' | 'suspended' | etc.

    // Numbers the user explicitly selected during onboarding
    selectedNumbers: [{ type: String }],

    isConnected:  { type: Boolean, default: false },
    lastSyncedAt: { type: Date,    default: null },
    syncStatus:   { type: String,  enum: ['idle', 'syncing', 'error'], default: 'idle' },
    syncError:    { type: String,  default: null },

    // Cursors for incremental sync (ISO datetime of last fetched record)
    callSyncCursor:    { type: String, default: null },
    messageSyncCursor: { type: String, default: null },
  },
  { timestamps: true }
);

export const TwilioAccount = model('TwilioAccount', twilioAccountSchema);

// ─── Call Logs ────────────────────────────────────────────────────────────────

const callLogSchema = new Schema(
  {
    userId: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
      index:    true,
    },

    organizationId: {
      type:  Schema.Types.ObjectId,
      ref:   'Organization',
      index: true,
    },

    // Twilio's unique call identifier — used as the upsert key
    callSid: { type: String, required: true },

    contact_number:  { type: String, default: null, index: true },
    twilio_number:   { type: String, default: null, index: true },

    // 'inbound' | 'outbound-api' | 'outbound-dial'
    direction: { type: String, index: true },

    // 'queued' | 'ringing' | 'in-progress' | 'completed' | 'busy' | 'failed' | 'no-answer' | 'canceled'
    status: { type: String, default: null, index: true },

    // Duration in seconds (Twilio returns this as a string — stored as Number)
    duration: { type: Number, default: 0 },

    // Pricing
    price:          { type: Number, default: null }, // negative in Twilio (cost)
    price_unit:     { type: String, default: null }, // e.g. 'USD'

    // Optional recording
    recording_url: { type: String, default: null },

    // Populated by a contact-matching job
    contact_name: { type: String, default: null },
    contactRef:   { type: Schema.Types.ObjectId, ref: 'Contact', default: null },

    // Forwarding / SIP destination (useful for call-tracking)
    forwarded_from: { type: String, default: null },

    callHour: { type: Number, default: null }, // 0-23, derived from startTime

    raw:        { type: Schema.Types.Mixed, default: null, select: false },
    created_at: { type: Date, index: true }, // mirrors Twilio's startTime
  },
  { timestamps: true }
);

callLogSchema.index({ userId: 1, created_at: -1 });
callLogSchema.index({ userId: 1, organizationId: 1, created_at: -1 });
callLogSchema.index({ userId: 1, callSid: 1 }, { unique: true });

export const TwilioCallLog = model('TwilioCallLog', callLogSchema);

// ─── Message Logs (SMS / MMS) ─────────────────────────────────────────────────

const messageLogSchema = new Schema(
  {
    userId: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
      index:    true,
    },

    organizationId: {
      type:  Schema.Types.ObjectId,
      ref:   'Organization',
      index: true,
    },

    // Twilio's unique message identifier
    messageSid: { type: String, required: true },

    contact_number: { type: String, default: null, index: true },
    twilio_number:  { type: String, default: null, index: true },

    // 'sms' | 'mms'
    type:      { type: String, default: 'sms' },
    direction: { type: String, index: true }, // 'inbound' | 'outbound-api' | 'outbound-reply'

    // 'delivered' | 'sent' | 'failed' | 'undelivered' | 'received' | 'queued'
    status: { type: String, default: null, index: true },

    message_body: { type: String, default: null },

    // MMS attachments (array of public URLs)
    media_urls: [{ type: String }],

    // Pricing
    price:      { type: Number, default: null },
    price_unit: { type: String, default: null },

    // Populated by a contact-matching job
    contact_name: { type: String, default: null },
    contactRef:   { type: Schema.Types.ObjectId, ref: 'Contact', default: null },

    // Error details — populated when status = 'failed' | 'undelivered'
    error_code:    { type: Number, default: null },
    error_message: { type: String, default: null },

    raw:        { type: Schema.Types.Mixed, default: null, select: false },
    created_at: { type: Date, index: true }, // mirrors Twilio's dateSent / dateCreated


    fromNumber: { type: String, default: null, index: true },
    toNumber: { type: String, default: null, index: true },
    contactNumber: { type: String, default: null, index: true },

    messageBody: { type: String, default: null },

    deliveryStatus: {
      type: String,
      enum: ['pending', 'sent', 'delivered', 'failed', 'read', 'bounced'],
      default: 'sent',
      index: true,
    },

    sentAt: { type: Date, default: null },
  },
  { timestamps: true }
);

messageLogSchema.index({ userId: 1, created_at: -1 });
messageLogSchema.index({ userId: 1, organizationId: 1, created_at: -1 });
messageLogSchema.index({ userId: 1, messageSid: 1 }, { unique: true });

export const TwilioMessageLog = model('TwilioMessageLog', messageLogSchema);
