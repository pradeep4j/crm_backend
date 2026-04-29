import mongoose from 'mongoose';

const { Schema, model, Types } = mongoose;

/**
 * SyncNormalizationCursor — Tracks normalization progress per provider per user.
 * 
 * Used to:
 * 1. Resume normalization if a worker crashes
 * 2. Prevent redundant queueing of records already processed
 * 3. Monitor sync/normalization velocity
 */

const syncNormalizationCursorSchema = new Schema(
  {
    // ─── Ownership ────────────────────────────────────────────────────
    userId: {
      type: Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },

    // ─── Provider & Type ──────────────────────────────────────────────
    provider: {
      type: String,
      enum: ['justcall', 'twilio'],
      required: true,
    },

    // ─── Normalization Cursors ────────────────────────────────────────
    // Last _id from raw CallLogs/TwilioLogs successfully queued for normalization
    lastNormalizedCallLogId: {
      type: Types.ObjectId,
      default: null,
    },
    lastNormalizedSmsLogId: {
      type: Types.ObjectId,
      default: null,
    },

    // Timestamp of cursor update (for monitoring lag)
    lastCursorUpdateAt: {
      type: Date,
      default: null,
    },

    // ─── Normalization Stats ──────────────────────────────────────────
    callsNormalizedCount: {
      type: Number,
      default: 0,
    },
    smsNormalizedCount: {
      type: Number,
      default: 0,
    },

    // Last error encountered during normalization
    lastError: {
      message: { type: String, default: null },
      timestamp: { type: Date, default: null },
    },
  },
  { timestamps: true }
);

// ─── Indexes ──────────────────────────────────────────────────────────

// Primary lookup: resume by user + provider
syncNormalizationCursorSchema.index({ userId: 1, provider: 1 }, { unique: true });

export const SyncNormalizationCursor = model('SyncNormalizationCursor', syncNormalizationCursorSchema);
