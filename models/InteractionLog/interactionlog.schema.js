import mongoose from "mongoose";

const interactionLogSchema = new mongoose.Schema({
  // ===== Multi-Tenant Isolation =====
  organizerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
    index: true
  },

  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    index: true
  },

  fanProfileId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "FanProfile",
    index: true
  },

  // ===== Interaction Classification =====
  type: {
    type: String,
    required: true,
    index: true
  },

  channel: {
    type: String,
    enum: ["email", "sms", "whatsapp", "ads", "system", "event"],
    index: true
  },

  provider: {
    type: String, // sendgrid, twilio, meta, internal
    index: true
  },

  // ===== Campaign & Revenue Linking =====
  campaignId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Campaign",
    index: true
  },

  orderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Order",
    index: true
  },

  eventId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Event",
    index: true
  },

  // ===== Financial Impact =====
  revenueAmount: {
    type: Number,
    default: 0
  },

  currency: String,

  // ===== Metadata =====
  metadata: {
    type: mongoose.Schema.Types.Mixed
  },

  // ===== Idempotency Protection =====
  externalEventId: {
    type: String,
    index: true
  },

  occurredAt: {
    type: Date,
    default: Date.now,
    index: true
  }

}, {
  timestamps: true
});

// Multi-tenant time-series query
interactionLogSchema.index({ organizerId: 1, occurredAt: -1 });

// Campaign performance
interactionLogSchema.index({ organizerId: 1, campaignId: 1 });

// User interaction history
interactionLogSchema.index({ organizerId: 1, userId: 1 });

// Prevent duplicate webhook events
interactionLogSchema.index(
  { organizerId: 1, externalEventId: 1 },
  { unique: true, sparse: true }
);
