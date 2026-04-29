import mongoose from 'mongoose';

const { Schema, model, Types } = mongoose;

/**
 * MasterCalls — Normalized call records from JustCall and Twilio.
 * Frontend-facing collection for unified call data across providers.
 * 
 * Raw provider logs (CallLogs, TwilioLogs) remain as immutable source of truth.
 * This collection is normalized and enriched with contact/fan data.
 */

const masterCallSchema = new Schema(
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
    providerCallId: {
      type: String,
      required: true,
      index: true,
    },

    // ─── Canonical Provider Record References ─────────────────────────
    // Audit trail: links back to raw CallLog or TwilioLog for compliance
    sourceLogs: [
      {
        source: { type: String, enum: ['CallLogs', 'TwilioLogs'] },
        _id: { type: Types.ObjectId },
      },
    ],

    // ─── Call Metadata ────────────────────────────────────────────────
    direction: {
      type: String,
      enum: ['inbound', 'outbound'],
      required: true,
      index: true,
    },

    // Normalized phone numbers (E.164 format: +<country><number>)
    fromNumber: {
      type: String,
      index: true,
    },
    toNumber: {
      type: String,
      index: true,
    },

    // ─── Contact Number for Enrichment (primary lookup key) ──────────
    // This is the phone number we'll enrich against FanProfile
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

    // ─── Call Duration & Status ──────────────────────────────────────
    duration: { type: Number, default: 0 }, // total seconds
    ringTime: { type: Number, default: 0 }, // seconds
    conversationTime: { type: Number, default: 0 }, // seconds
    handleTime: { type: Number, default: 0 }, // seconds

    disposition: { type: String, default: null }, // e.g., "completed", "missed", "failed"
    status: {
      type: String,
      enum: ['completed', 'failed', 'missed', 'busy', 'no_answer'],
      default: 'completed',
    },

    // ─── Recording & Cost ────────────────────────────────────────────
    recordingUrl: { type: String, default: null },
    cost: { type: Number, default: 0 }, // normalized cost in cents or provider units

    // ─── Agent/Team Tracking ─────────────────────────────────────────
    agentId: {
      type: String, // Provider-specific agent ID
      index: true,
    },
    agentName: { type: String, default: null },
    teamId: { type: String, default: null },

    // ─── Timestamps ──────────────────────────────────────────────────
    startTime: {
      type: Date,
      required: true,
      index: true,
    },
    endTime: { type: Date, default: null },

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
    // Store provider-specific fields not in normalized schema
    providerMetadata: {
      type: Schema.Types.Mixed,
      default: {},
      select: false, // exclude by default to reduce payload
    },

    // ─── Notes & Custom Fields ────────────────────────────────────────
    notes: { type: String, default: null },
  },
  { timestamps: true }
);

// ─── Compound Indexes ─────────────────────────────────────────────────

// 1. Prevent duplicate calls (upsert key)
masterCallSchema.index({ userId: 1, provider: 1, providerCallId: 1 }, { unique: true });

// 2. Optimize for enrichment queue queries (get pending calls since date)
masterCallSchema.index({ userId: 1, organizationId: 1, enrichmentStatus: 1, createdAt: -1 });

// 3. Support dashboard: calls by agent over time
masterCallSchema.index({ userId: 1, agentId: 1, startTime: -1 });

// 4. Support filtering by provider across tenant
masterCallSchema.index({ organizationId: 1, provider: 1, startTime: -1 });

// 5. Enrichment status tracking (monitor failed enrichment)
masterCallSchema.index({ enrichmentStatus: 1, enrichedAt: 1 });

export const MasterCall = model('MasterCall', masterCallSchema);
