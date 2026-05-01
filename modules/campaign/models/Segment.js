import mongoose from 'mongoose';

const segmentSchema = new mongoose.Schema(
  {
    name:            { type: String, required: true },
    rules:           { type: mongoose.Schema.Types.Mixed, required: true }, // flexible rule DSL
    estimatedSize:   { type: Number, default: 0 },
    lastEvaluatedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.model('Segment', segmentSchema);
