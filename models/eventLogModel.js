import mongoose from "mongoose";

const eventLogSchema = new mongoose.Schema({
  eventId: { type: String, unique: true },
  type: String,
  processedAt: { type: Date, default: Date.now }
});

export const EventLog =
  mongoose.models.EventLog ||
  mongoose.model("EventLog", eventLogSchema);