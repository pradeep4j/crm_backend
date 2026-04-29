import mongoose from "mongoose";

const messageSchema = new mongoose.Schema({
  lead_id: mongoose.Schema.Types.ObjectId,
  channel: String,
  subject: String,
  message_text: String,
  raw_text: String,
  created_at: { type: Date, default: Date.now }
});

const processedEmailSchema = new mongoose.Schema({
  messageId: { type: String, unique: true },
  processed_at: { type: Date, default: Date.now }
});

export const Message = mongoose.model('Message', messageSchema);
export const ProcessedEmail = mongoose.model('ProcessedEmail', processedEmailSchema);