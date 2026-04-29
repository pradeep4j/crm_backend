import mongoose from "mongoose";
import { User } from "./userModel.js";

const integrationAccountSchema = new mongoose.Schema({
  userId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User', 
    required: true 
  },
  platform: { type: String, enum: ['eventbrite', 'facebook', 'instagram'], required: true },
  platformAccountId: { type: String, required: true }, // The FB Page ID or IG ID
  accountName: String, 
  
  // SECURE CREDENTIALS
  accessToken: { type: String, required: true }, // Store as AES-256 Encrypted String
  refreshToken: { type: String }, 
  tokenExpiry: { type: Date },
  
  // CONFIGURATION
  syncSettings: {
    autoSyncLeads: { type: Boolean, default: true },
    enrichProfileData: { type: Boolean, default: false },
    lastSuccessfulSync: Date
  },
  status: { 
    type: String, 
    enum: ['active', 'action_required', 'suspended'], 
    default: 'active' 
  }
}, { timestamps: true });

integrationAccountSchema.index({ userId: 1, platform: 1 }, { unique: true });

export const IntegrationAccount = mongoose.model('IntegrationAccount', integrationAccountSchema);