import mongoose from "mongoose";

const { Schema, model, Types } = mongoose;

const orderSchema = new Schema(
  {
    organizationId: {
      type: Types.ObjectId,
      ref: "Organization",
      required: true,
      index: true,
    },
    
    eventId: {
      type: Types.ObjectId,
      ref: "Events",
      required: true,
      index: true,
    },

    platform: {
      type: String,
      enum: ["tixmojo", "eventbrite", "allevents"],
      required: true,
    },

    externalOrderId: {
      type: String,
      index: true,
    },

    // 👤 Standardized Customer Info
    customer: {
      name: { type: String },
      email: { type: String, required: true, index: true },
      phone: { type: String },
    },

    // 💰 Financials (Stored in CENTS. e.g., $10.50 USD is stored as 1050)
    financials: {
      currency: { type: String, required: true, uppercase: true }, // e.g., "USD", "AUD", "SGD"
      grossValue: { type: Number, required: true, default: 0 },
      platformFee: { type: Number, default: 0 },
      tax: { type: Number, default: 0 },
      netValue: { type: Number, required: true, default: 0 },
    },

    status: {
      type: String,
      enum: ["pending", "completed", "refunded", "disputed"],
      required: true,
      index: true,
    },

    // 🎟️ Line Items (What they actually bought)
    tickets: [
      {
        externalTicketClassId: { type: String },
        name: { type: String }, // e.g., "General Admission"
        quantity: { type: Number, required: true },
        unitPriceCents: { type: Number, required: true },
      },
    ],

    // 🛡️ Webhook Idempotency
    // Webhooks often retry if network latency occurs. We store the unique webhook event ID here 
    // to guarantee we never process the exact same order transaction twice.
    idempotencyKey: {
      type: String,
      index: true,
      unique: true,
      sparse: true,
    },
  },
  { timestamps: true }
);

// 🔥 Enterprise Indexes
// 1. Prevent duplicate orders across platforms
orderSchema.index(
  { platform: 1, externalOrderId: 1 },
  { unique: true, sparse: true }
);

// 2. Optimized for financial reporting dashboards (getting totals for an event)
orderSchema.index({ eventId: 1, status: 1 });

export const Order = model("Order", orderSchema);