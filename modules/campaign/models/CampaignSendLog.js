import mongoose from 'mongoose';

const campaignSendLogSchema = new mongoose.Schema(
  {
    campaignId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true },
    messageId:   { type: mongoose.Schema.Types.ObjectId, ref: 'CampaignMessage', required: true },
    userId:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status:      { type: String, enum: ['queued', 'sent', 'delivered', 'failed', 'bounced'], default: 'queued' },
    sentAt:      { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    metadata:    { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  {
    timestamps: true,
    // append-only: no updates allowed at the application layer
  }
);

campaignSendLogSchema.index({ campaignId: 1, userId: 1 });
campaignSendLogSchema.index({ messageId: 1, status: 1 });

export default mongoose.model('CampaignSendLog', campaignSendLogSchema);
