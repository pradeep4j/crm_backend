import mongoose from "mongoose";

const { Schema, model, Types } = mongoose;

const eventsAllSchema = new Schema(
  {
    organizationId: {
      type: Types.ObjectId,
      ref: "Organization",
      required: true,
      index: true,
    },

    // Identifies the source of truth
    platform: {
      type: String,
      enum: ["tixmojo", "eventbrite", "allevents"],
      required: true,
    },

    // The ID from the external platform (null if the event was created natively in Tixmojo)
    externalEventId: {
      type: String,
      index: true,
    },

    // 🔍 Normalized Data (Strictly formatted for your UI and filter system)
    name: { type: String, required: true },

    // Always store dates in UTC, but keep the local timezone string to render correctly for the user
    dates: {
      startUtc: { type: Date, required: true, index: true },
      endUtc:   { type: Date },
      timezone: { type: String, required: true }, // e.g., "Australia/Sydney", "Asia/Singapore"
    },

    status: {
      type: String,
      enum: ["draft", "published", "completed", "canceled"],
      default: "draft",
      index: true,
    },

    // 🌏 Location slug used for cross-platform event grouping.
    //
    // Derived from the venue's city + country code, normalised to lowercase
    // with underscores: "melbourne_au", "new_york_us", "online".
    //
    // Used in the two-step MasterEvent resolution in sync.service.js:
    //   Step 2 queries (organizationId, citySlug, dates.startUtc ± 30 min)
    //   to detect when an event from a new platform matches an existing master.
    //
    // Never updated after the initial write — if a venue changes, the event
    // was genuinely moved and should be treated as a different physical event.
    citySlug: {
      type: String,
      index: true,
    },

    // 🎯 The Engine for your Union/Intersection Filters
    // Storing these as arrays of strings allows MongoDB to use incredibly fast $in (union) and $all (intersection) queries
    categories:   [{ type: String, index: true }],
    tags:         [{ type: String, index: true }],
    locationType: { type: String, enum: ["venue", "online", "tba"], index: true },

    // 📦 Platform-Specific Quirks
    // Keep raw webhooks or unique platform data here so it doesn't pollute your main schema
    platformMetadata: {
      type: Schema.Types.Mixed,
    },

    // When this master was last refreshed from any upstream platform
    lastSyncedAt: {
      type: Date,
    },
  },
  { timestamps: true }
);

// 🔥 Enterprise Indexes

// 1. Text index for rapid search bar queries on the event name
eventsAllSchema.index({ name: "text" });

// 2. Compound index to ensure we don't duplicate events if Eventbrite fires a webhook twice
eventsAllSchema.index(
  { platform: 1, externalEventId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      externalEventId: { $exists: true, $type: "string" },
    },
  }
);

// 3. Compound index for your most common filter combinations (e.g., finding published events by org)
eventsAllSchema.index({ organizationId: 1, status: 1, "dates.startUtc": 1 });

// 4. Location + time resolution index.
//    Used by sync.service.js Step 2 to detect cross-platform duplicates:
//    query is (organizationId, citySlug, dates.startUtc range).
//    The organizationId prefix ensures the scan is always org-scoped.
eventsAllSchema.index({ organizationId: 1, citySlug: 1, "dates.startUtc": 1 });

export const Events = model("Events", eventsAllSchema);