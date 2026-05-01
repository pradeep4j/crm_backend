import mongoose from 'mongoose';

const campaignEngagementSchema = new mongoose.Schema(
  {
    campaignId:      { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true },
    messageId:       { type: mongoose.Schema.Types.ObjectId, ref: 'CampaignMessage', required: true },
    userId:          { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    opened:          { type: Boolean, default: false },
    clicked:         { type: Boolean, default: false },
    clickData:       { type: mongoose.Schema.Types.Mixed, default: {} }, // { url, timestamp, ... }
    converted:       { type: Boolean, default: false },
    conversionValue: { type: Number, default: 0 },
    updatedAt:       { type: Date, default: Date.now },
  },
  { timestamps: true }
);

// One engagement doc per user per message
campaignEngagementSchema.index({ campaignId: 1, messageId: 1, userId: 1 }, { unique: true });

export default mongoose.model('CampaignEngagement', campaignEngagementSchema);
