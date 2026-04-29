import mongoose from "mongoose";

const platformAccountSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  platform: {
    type: String,
    enum: ['facebook', 'instagram', 'eventbrite', 'google'],
    required: true
  },

  platformAccountId: {
    type: String,
    required: true
  },
  externalOrganizationId: String, // e.g., Eventbrite organizer ID or Facebook page ID

  accountName: String,
  category: String,
  profilePicture: String,

  // 🔐 PAGE / IG TOKEN
  accessToken: {
    encrypted: { type: String, required: true },
    iv: { type: String, required: true },
    authTag: { type: String, required: true }
  }, // encrypted
  tokenExpiry: Date,

  isPrimary: { type: Boolean, default: false },

  status: {
    type: String,
    enum: ['active', 'revoked'],
    default: 'active'
  },

  lastSyncedFromUser: { type: Date },
  failureCount: { type: Number, default: 0 },

  // 🔗 Webhook subscription ID (generic for multi-platform support)
  webhookId: { type: String }

}, { timestamps: true });

platformAccountSchema.index(
  { platform: 1, platformAccountId: 1 },
  { unique: true }
);

export const PlatformAccount = mongoose.model(
  'PlatformAccount',
  platformAccountSchema
);