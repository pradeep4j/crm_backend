import mongoose from 'mongoose';

const campaignAttributionSchema = new mongoose.Schema(
  {
    campaignId:   { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true },
    userId:       { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    eventId:      { type: mongoose.Schema.Types.ObjectId, ref: 'Event', default: null },
    ticketId:     { type: mongoose.Schema.Types.ObjectId, default: null },
    source:       { type: String }, // e.g. 'email', 'sms'
    messageId:    { type: mongoose.Schema.Types.ObjectId, ref: 'CampaignMessage', default: null },
    attributedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

campaignAttributionSchema.index({ campaignId: 1, userId: 1 });

export default mongoose.model('CampaignAttribution', campaignAttributionSchema);
