/**
 * models/eventbrite/ebRawEvent.model.js
 *
 * Immutable source-of-truth for every Eventbrite event payload.
 *
 * Rules:
 *  - `payload` is stored verbatim — exactly what the Eventbrite API returned.
 *    No field is renamed, dropped, or transformed before writing here.
 *  - This document is never deleted; it is only updated when Eventbrite
 *    returns a newer version of the same event.
 *  - `syncedAt` is null until the corresponding MasterEvent write succeeds.
 *    Any document where syncedAt is null is eligible for re-processing.
 *  - `fetchedAt` records when WE pulled the data, not Eventbrite's own timestamps.
 */

import mongoose from "mongoose";

const { Schema, model, models } = mongoose;

const EbRawEventSchema = new Schema(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },

    // Eventbrite's own event id — stored as String to avoid JS Number overflow
    externalId: {
      type: String,
      required: true,
    },

    // Verbatim API payload — every field Eventbrite ever sends is preserved here
    payload: {
      type: Schema.Types.Mixed,
      required: true,
    },

    // When this worker fetched the data from the Eventbrite API
    fetchedAt: {
      type: Date,
      required: true,
    },

    // Set after the corresponding MasterEvent upsert completes successfully.
    // null  → raw write succeeded but master write has not yet run (or failed).
    // Date  → master write completed; document is fully processed.
    syncedAt: {
      type: Date,
      default: null,
    },
  },
  {
    // Explicit fetchedAt/syncedAt — no auto createdAt/updatedAt noise
    timestamps: false,
    collection: "eb_raw_events",
  }
);

// Primary lookup key — also enforces one raw doc per event per org
EbRawEventSchema.index({ organizationId: 1, externalId: 1 }, { unique: true });

// Recovery index: find all raw docs whose master write never completed
EbRawEventSchema.index({ organizationId: 1, syncedAt: 1 });


export const EbRawEvent =
  models.EbRawEvent ?? model("EbRawEvent", EbRawEventSchema);




// =========================================================================================
// Raw Order Schema

const EbRawOrderSchema = new Schema(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },
 
    // Eventbrite's own order id — stored as String to avoid JS Number overflow
    externalId: {
      type: String,
      required: true,
    },
 
    // Denormalised for recovery queries — avoids parsing payload to filter by event
    externalEventId: {
      type: String,
      required: true,
      index: true,
    },
 
    // Verbatim API payload — every field, including nested attendees, is preserved
    payload: {
      type: Schema.Types.Mixed,
      required: true,
    },
 
    // When this worker fetched the data from the Eventbrite API
    fetchedAt: {
      type: Date,
      required: true,
    },
 
    // Set after the corresponding MasterOrder upsert completes successfully.
    // null  → raw write succeeded but master write has not yet run (or failed).
    // Date  → master write completed; document is fully processed.
    syncedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: false,
    collection: "eb_raw_orders",
  }
);
 
// Primary lookup key — one raw doc per order per org
EbRawOrderSchema.index({ organizationId: 1, externalId: 1 }, { unique: true });
 
// Recovery: find unprocessed orders for a specific event
EbRawOrderSchema.index({ organizationId: 1, externalEventId: 1, syncedAt: 1 });

export const EbRawOrder =
  models.EbRawOrder ?? model("EbRawOrder", EbRawOrderSchema);
 


// =========================================================================================
// Raw Attendee Schema
 

const EbRawAttendeeSchema = new Schema(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },
 
    // Eventbrite's own attendee id — stored as String to avoid JS Number overflow
    externalId: {
      type: String,
      required: true,
    },
 
    // Denormalised for recovery queries
    externalEventId: {
      type: String,
      required: true,
      index: true,
    },
 
    // Denormalised — may be null if the attendee arrived via the attendees
    // API endpoint rather than embedded inside an order payload
    externalOrderId: {
      type: String,
      default: null,
    },
 
    // "inline"   → came from order.attendees (expand=attendees path)
    // "webhook"  → came from an Eventbrite webhook event
    // "api"      → fetched directly from the /attendees endpoint
    source: {
      type: String,
      enum: ["inline", "webhook", "api"],
      required: true,
    },
 
    // Verbatim API payload
    payload: {
      type: Schema.Types.Mixed,
      required: true,
    },
 
    // When this worker received / fetched the data
    fetchedAt: {
      type: Date,
      required: true,
    },
 
    // Set after FanProfile + PlatformTicket writes both complete successfully.
    // null  → raw write succeeded but downstream writes have not yet run (or failed).
    // Date  → fully processed.
    syncedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: false,
    collection: "eb_raw_attendees",
  }
);
 
// Primary lookup key — one raw doc per attendee per org
EbRawAttendeeSchema.index(
  { organizationId: 1, externalId: 1 },
  { unique: true }
);
 
// Recovery: find unprocessed attendees for a specific event
EbRawAttendeeSchema.index({
  organizationId: 1,
  externalEventId: 1,
  syncedAt: 1,
});
 
export const EbRawAttendee =
  models.EbRawAttendee ?? model("EbRawAttendee", EbRawAttendeeSchema);

  
// =========================================================================================
// AuditLog Schema

const EbWebhookAuditLogSchema = new Schema(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },
 
    // The raw action string from config.action, e.g. "ticket_class.updated"
    action: {
      type: String,
      required: true,
    },
 
    // Derived from the final path segment of the webhook URL,
    // e.g. "ticket_classes", "events", "attendees", "barcodes"
    resourceType: {
      type: String,
      required: true,
    },
 
    // Eventbrite id of the notified resource — stored as String to avoid
    // JS Number overflow on large Eventbrite numeric ids
    resourceId: {
      type: String,
      required: true,
    },
 
    // Populated for sub-resources only (when the URL has two /type/id pairs).
    // null for top-level resources such as events, orders, and attendees.
    parentType: {
      type: String,
      default: null,
    },
    parentId: {
      type: String,
      default: null,
    },
 
    // Verbatim object returned by the Eventbrite API for this resource URL.
    // For sub-resources this is the sub-resource payload (e.g. the ticket class
    // object), not the parent event.
    payload: {
      type: Schema.Types.Mixed,
      required: true,
    },
 
    // When OUR webhook controller received and acknowledged this delivery
    receivedAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: false,
    collection: "eb_webhook_audit_logs",
  }
);
 
// Primary query pattern: "show me all audit entries for this resource"
EbWebhookAuditLogSchema.index({ organizationId: 1, resourceType: 1, resourceId: 1, receivedAt: -1 });
 
// Sub-resource lookups: "show me all ticket_class changes for event 123"
EbWebhookAuditLogSchema.index({ organizationId: 1, parentType: 1, parentId: 1, receivedAt: -1 });
 
// Action-level reporting: "how many ticket_class.updated events hit us last week"
EbWebhookAuditLogSchema.index({ organizationId: 1, action: 1, receivedAt: -1 });
 
 
export const EbWebhookAuditLog =
  models.EbWebhookAuditLog ?? model("EbWebhookAuditLog", EbWebhookAuditLogSchema);
 