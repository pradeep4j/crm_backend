import mongoose from 'mongoose';

const campaignSchema = new mongoose.Schema(
  {
    name:      { type: String, required: true },
    type:      { type: String, enum: ['one-time', 'drip', 'triggered'], required: true },
    goal:      { type: String },
    status:    { type: String, enum: ['draft', 'active', 'paused', 'completed', 'archived'], default: 'draft' },
    eventId:   { type: mongoose.Schema.Types.ObjectId, ref: 'Event', default: null },
    segmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Segment', default: null },
    schedule: {
      startAt:  { type: Date },
      timezone: { type: String, default: 'UTC' },
    },
    settings: {
      sendStrategy:    { type: String, enum: ['immediate', 'scheduled', 'drip'], default: 'immediate' },
      maxSendsPerUser: { type: Number, default: 1 },
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

export default mongoose.model('Campaign', campaignSchema);
