import mongoose from 'mongoose';

const { Schema, model, Types } = mongoose;

/**
 * MasterSms — Normalized SMS/message records from JustCall and Twilio.
 * Frontend-facing collection for unified SMS data across providers.
 * 
 * Raw provider logs remain as immutable source of truth.
 * This collection is normalized and enriched with contact/fan data.
 */

const masterSmsSchema = new Schema(
  {
    // ─── Ownership & Tenancy ──────────────────────────────────────────
    userId: {
      type: Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    organizationId: {
      type: Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },

    // ─── Provider Identification ──────────────────────────────────────
    provider: {
      type: String,
      enum: ['justcall', 'twilio'],
      required: true,
      index: true,
    },
    providerMessageId: {
      type: String,
      required: true,
      index: true,
    },

    // ─── Canonical Provider Record References ─────────────────────────
    // Audit trail: links back to raw SmsLog or TwilioLog for compliance
    sourceLogs: [
      {
        source: { type: String, enum: ['SmsLogs', 'TwilioLogs'] },
        _id: { type: Types.ObjectId },
      },
    ],

    // ─── Message Metadata ────────────────────────────────────────────
    direction: {
      type: String,
      enum: ['inbound', 'outbound'],
      required: true,
      index: true,
    },

    // Normalized phone numbers (E.164 format)
    fromNumber: {
      type: String,
      index: true,
    },
    toNumber: {
      type: String,
      index: true,
    },

    // ─── Contact Number for Enrichment (primary lookup key) ──────────
    contactNumber: {
      type: String,
      index: true,
    },

    locations: [
      {
        city: { type: String, default: null },
        state: { type: String, default: null },
        country: { type: String, default: null },
        isPrimary: { type: Boolean, default: false },
      }
    ],

    // ─── Message Content ─────────────────────────────────────────────
    messageBody: { type: String, default: null },
    messageType: {
      type: String,
      enum: ['sms', 'mms'],
      default: 'sms',
    },

    // Media attachments (for MMS)
    mediaUrls: [{ type: String }],

    // ─── Delivery Status ─────────────────────────────────────────────
    deliveryStatus: {
      type: String,
      enum: ['pending', 'sent', 'delivered', 'failed', 'read', 'bounced'],
      default: 'sent',
      index: true,
    },
    deliveryError: { type: String, default: null },

    // ─── Agent/Team Tracking ─────────────────────────────────────────
    agentId: {
      type: String,
      index: true,
    },
    agentName: { type: String, default: null },
    teamId: { type: String, default: null },

    // ─── Timestamps ──────────────────────────────────────────────────
    sentAt: {
      type: Date,
      required: true,
      index: true,
    },
    deliveredAt: { type: Date, default: null },
    readAt: { type: Date, default: null },

    // ─── Enrichment Status ────────────────────────────────────────────
    // Prevents duplicate enrichment and enables resume/retry workflows
    enrichmentStatus: {
      type: String,
      enum: ['pending', 'enriching', 'enriched', 'failed', 'skipped'],
      default: 'pending',
      index: true,
    },
    enrichmentError: { type: String, default: null },
    enrichedAt: { type: Date, default: null },

    // ─── Linked Contact (after enrichment) ────────────────────────────
    fanProfileId: {
      type: Types.ObjectId,
      ref: 'FanProfile',
      default: null,
      index: true,
    },

    // ─── Raw Provider Data (reference) ────────────────────────────────
    providerMetadata: {
      type: Schema.Types.Mixed,
      default: {},
      select: false,
    },

    // ─── Notes & Custom Fields ────────────────────────────────────────
    notes: { type: String, default: null },
  },
  { timestamps: true }
);

// ─── Compound Indexes ─────────────────────────────────────────────────

// 1. Prevent duplicate messages (upsert key)
masterSmsSchema.index({ userId: 1, provider: 1, providerMessageId: 1 }, { unique: true });

// 2. Optimize for enrichment queue queries (get pending messages since date)
masterSmsSchema.index({ userId: 1, organizationId: 1, enrichmentStatus: 1, createdAt: -1 });

// 3. Support dashboard: messages by agent over time
masterSmsSchema.index({ userId: 1, agentId: 1, sentAt: -1 });

// 4. Support filtering by provider across tenant
masterSmsSchema.index({ organizationId: 1, provider: 1, sentAt: -1 });

// 5. Enrichment status tracking
masterSmsSchema.index({ enrichmentStatus: 1, enrichedAt: 1 });

export const MasterSms = model('MasterSms', masterSmsSchema);
