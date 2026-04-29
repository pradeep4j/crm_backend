import mongoose from "mongoose";

const platformTicketSchema = new mongoose.Schema({
  // Foreign Keys
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
  contact_id: { type: mongoose.Schema.Types.ObjectId, ref: "FanProfile", sparse: true, index: true },
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: "Events", required: true },
  
  // Platform Identifiers
  platform: { type: String, enum: ["eventbrite", "allevents", "tixmojo"], required: true },
  externalAttendeeId: { type: String, required: true }, // The Eventbrite Attendee ID
  externalOrderId: { type: String },                    // The Eventbrite Order ID
  
  // Ticket Data
  ticketClass: { type: String }, // e.g., "General Admission"
  status: { type: String, enum: ["active", "refunded", "cancelled"], default: "active" },
  
  // Scanning Data
  scanStatus: { type: Boolean, default: false },
  barcode: { type: String },
  scannedAt: { type: Date }
}, { timestamps: true });

// Prevent duplicate attendee imports
platformTicketSchema.index({ platform: 1, externalAttendeeId: 1 }, { unique: true });

export const PlatformTicket = mongoose.models.PlatformTicket || mongoose.model("PlatformTicket", platformTicketSchema);