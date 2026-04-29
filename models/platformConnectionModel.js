import mongoose from "mongoose";

const platformConnectionSchema = new mongoose.Schema({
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

  // 🔐 USER LEVEL TOKEN
  userAccessToken: {
    encrypted: { type: String, required: true },
    iv: { type: String, required: true },
    authTag: { type: String, required: true }
  },
  refreshToken: {
    encrypted: String,
    iv: String,
    authTag: String,
  },
  tokenExpiry: { type: Date },

  status: {
    type: String,
    enum: ['active', 'action_required', 'suspended'],
    default: 'active'
  },

  refreshCount: { type: Number, default: 0 },
  failureCount: { type: Number, default: 0 },
  lastRefreshed: { type: Date }

}, { timestamps: true });

platformConnectionSchema.index(
  { userId: 1, platform: 1 },
  { unique: true }
);

export const PlatformConnection = mongoose.model(
  'PlatformConnection',
  platformConnectionSchema
);