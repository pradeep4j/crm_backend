import mongoose from 'mongoose';

const campaignMessageSchema = new mongoose.Schema(
  {
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true },
    type:       { type: String, enum: ['email', 'sms', 'push'], required: true },
    subject:    { type: String },
    templateId: { type: mongoose.Schema.Types.ObjectId, ref: 'Template', required: true },
    delay:      { type: Number, default: 0 }, // delay in minutes from previous step
    trigger:    { type: String, default: null }, // e.g. 'opened', 'clicked', 'converted'
    order:      { type: Number, required: true },
  },
  { timestamps: true }
);

campaignMessageSchema.index({ campaignId: 1, order: 1 });

export default mongoose.model('CampaignMessage', campaignMessageSchema);
