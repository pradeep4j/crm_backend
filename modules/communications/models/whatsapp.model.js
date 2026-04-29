/**
 * whatsapp.model.js
 *
 * WhatsApp-specific collections.
 * All messages (inbound, outbound, campaign-originated) share a single
 * collection. Campaigns live in a separate collection for reporting.
 *
 * Provider-agnostic at the top level — Phase 1 is Twilio only.
 * The `provider` field allows JustCall (Phase 2) to write to the same
 * collection without schema migrations.
 */

import mongoose from 'mongoose';

const { Schema, model } = mongoose;

// ─── WhatsApp Message ─────────────────────────────────────────────────────────

const whatsappMessageSchema = new Schema(
  {
    organizationId: {
      type:     Schema.Types.ObjectId,
      ref:      'Organization',
      required: true,
      index:    true,
    },

    // Provider — extensible for Phase 2
    provider: {
      type:    String,
      enum:    ['twilio', 'justcall'],
      default: 'twilio',
      index:   true,
    },

    // Provider's native message identifier — used as the upsert key
    providerSid: { type: String, required: true },

    // E.164, whatsapp: prefix stripped before storage
    fromNumber: { type: String, required: true, index: true },
    toNumber:   { type: String, required: true, index: true },

    // The org's WhatsApp-enabled number (whichever side belongs to the org)
    ourNumber:     { type: String, index: true },
    contactNumber: { type: String, index: true }, // the external party

    direction: {
      type:  String,
      enum:  ['inbound', 'outbound'],
      index: true,
    },

    status: {
      type:    String,
      enum:    ['queued', 'sent', 'delivered', 'read', 'failed', 'received', 'undelivered'],
      default: 'queued',
      index:   true,
    },

    body:      { type: String, default: null },
    mediaUrls: [{ type: String }],

    // Set when direction = 'outbound' and sent as part of a bulk campaign
    campaignId: { type: Schema.Types.ObjectId, ref: 'WhatsAppCampaign', default: null, index: true },

    // Resolved from contact-matching job — populated asynchronously
    fanProfileId: { type: Schema.Types.ObjectId, ref: 'Contact', default: null },
    displayName:  { type: String, default: null },

    // Error details
    errorCode:    { type: Number, default: null },
    errorMessage: { type: String, default: null },

    // Canonical send/receive time (mirrors Twilio's dateSent)
    sentAt: { type: Date, default: null, index: true },

    // Webhook received timestamp — useful for latency debugging
    webhookReceivedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Compound indexes for inbox queries
whatsappMessageSchema.index({ organizationId: 1, ourNumber: 1, sentAt: -1 });
whatsappMessageSchema.index({ organizationId: 1, ourNumber: 1, contactNumber: 1, sentAt: 1 });
// Upsert key
whatsappMessageSchema.index({ organizationId: 1, providerSid: 1 }, { unique: true });

export const WhatsAppMessage = model('WhatsAppMessage', whatsappMessageSchema);

// ─── WhatsApp Campaign ────────────────────────────────────────────────────────

const whatsappCampaignSchema = new Schema(
  {
    organizationId: {
      type:     Schema.Types.ObjectId,
      ref:      'Organization',
      required: true,
      index:    true,
    },

    name:       { type: String, required: true },
    fromNumber: { type: String, required: true },

    messageType: {
      type: String,
      enum: ['freeform', 'template'],
      default: 'freeform',
    },

    // Only set when messageType = 'template'
    templateId: { type: String, default: null },

    body:     { type: String, required: false },
    mediaUrl: { type: String, default: null },

    // Raw recipient list as provided by the user at creation time
    recipients: {
      fanProfileIds: [{ type: Schema.Types.ObjectId, ref: 'Contact' }],
      segmentIds:    [{ type: Schema.Types.ObjectId }],
      rawNumbers:    [{ type: String }],
    },

    recipientCount: { type: Number, default: 0 },

    status: {
      type:    String,
      enum:    ['draft', 'scheduled', 'running', 'completed', 'failed'],
      default: 'draft',
      index:   true,
    },

    // ISO datetime — null means send immediately
    scheduledAt: { type: Date, default: null },
    startedAt:   { type: Date, default: null },
    completedAt: { type: Date, default: null },

    // Delivery counters — atomically incremented by webhook handler
    sentCount:      { type: Number, default: 0 },
    deliveredCount: { type: Number, default: 0 },
    readCount:      { type: Number, default: 0 },
    failedCount:    { type: Number, default: 0 },

    // Job reference — populated when dispatched to queue (Phase 2)
    jobId: { type: String, default: null },
  },
  { timestamps: true }
);

whatsappCampaignSchema.index({ organizationId: 1, createdAt: -1 });
whatsappCampaignSchema.index({ organizationId: 1, status: 1, scheduledAt: 1 });

export const WhatsAppCampaign = model('WhatsAppCampaign', whatsappCampaignSchema);

// ─── WhatsApp Sync State ────────────────────────────────────────────────────────

const whatsappSyncStateSchema = new Schema(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    // The E.164 number (without the whatsapp: prefix)
    ourNumber: { 
      type: String, 
      required: true, 
      index: true 
    },
    // The bookmark: when the last successful sync occurred
    lastSyncedAt: { 
      type: Date, 
      default: null 
    },
    syncStatus: {
      type: String,
      enum: ['idle', 'syncing', 'failed'],
      default: 'idle',
    },
    syncError: { 
      type: String, 
      default: null 
    },
  },
  { timestamps: true }
);

// Compound index to ensure one sync state per number per organization
whatsappSyncStateSchema.index({ organizationId: 1, ourNumber: 1 }, { unique: true });

export const WhatsappSyncState = model('WhatsappSyncState', whatsappSyncStateSchema);