import mongoose from "mongoose";

const { Schema, model, Types } = mongoose;

const organizationMappingSchema = new Schema(
  {
    organizationId: {
      type: Types.ObjectId,
      ref: "Organization",
      required: true,
      index: true,
    },

    platform: {
      type: String,
      enum: ["eventbrite", "allevents"],
      required: true,
    },

    // 🔐 Links to the OAuth connection (where the tokens live)
    platformAccountId: {
      type: Types.ObjectId,
      ref: "PlatformAccount",
      required: true,
    },

    // ⚙️ Mapping Configurations
    config: {
      // 🎯 The exact Organizer ID they selected from the dropdown
      activeOrganizerName: { type: String, required: false }, 
      activeOrganizerId: { type: String, required: true }, 

      // 🏢 The Eventbrite Organization ID required for V3 API calls (e.g., creating webhooks)
      eventbriteOrganizationId: { type: String, required: true },

      syncAttendees: { type: Boolean, default: true },
      importPastEvents: { type: Boolean, default: false },
      webhookEnabled: { type: Boolean, default: true }, // Controls whether webhook data is pulled for this org
    },

    status: {
      type: String,
      enum: ["active", "paused"],
      default: "active",
    },
  },
  { timestamps: true }
);

organizationMappingSchema.index({ organizationId: 1, platform: 1 }, { unique: true });

export const OrganizationMapping = model("OrganizationMapping", organizationMappingSchema);