import mongoose from "mongoose";

const { Schema, model, Types } = mongoose;

const failureLogSchema = new Schema(
  {
    // Which sync pipeline produced this failure
    pipeline: {
      type: String,
      enum: ["eventbrite-sync-events", "eventbrite-sync-orders", "eventbrite-sync-attendees", "eventbrite-process-webhook"],
      required: true,
      index: true,
    },

    // The BullMQ job ID that failed
    jobId: {
      type: String,
      required: true,
    },

    // High-level label so dashboards can group failures without parsing messages
    failureType: {
      type: String,
      enum: [
        "EVENTBRITE_API_ERROR",   // Eventbrite returned a non-2xx
        "UPSERT_ERROR",           // MongoDB write failed
        "MAPPING_ERROR",          // Data normalization / transform failed
        "UNKNOWN",
      ],
      default: "UNKNOWN",
      index: true,
    },

    // Context identifying what was being processed when the failure occurred
    context: {
      organizationId: { type: Types.ObjectId, ref: "Organization" },
      platform: { type: String, default: "eventbrite" },
      externalEventId: { type: String },   // set for sync-orders jobs
      externalOrderId: { type: String },   // set if a specific order failed
    },

    // The error itself
    error: {
      message: { type: String, required: true },
      stack: { type: String },
      // HTTP details when the failure was an upstream API call
      httpStatus: { type: Number },
      httpBody: { type: Schema.Types.Mixed },
    },

    // The raw job data payload at the time of failure – invaluable for replays
    jobPayload: {
      type: Schema.Types.Mixed,
    },

    // How many times BullMQ attempted this job before giving up
    attemptsMade: {
      type: Number,
      default: 1,
    },

    resolvedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

// Fast look-ups for an ops failure dashboard
failureLogSchema.index({ pipeline: 1, createdAt: -1 });
failureLogSchema.index({ "context.organizationId": 1, createdAt: -1 });
failureLogSchema.index({ resolvedAt: 1 }); // null = unresolved

export const FailureLog = model("FailureLog", failureLogSchema);