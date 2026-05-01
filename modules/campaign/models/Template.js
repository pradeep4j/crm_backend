import mongoose from 'mongoose';

const templateSchema = new mongoose.Schema(
  {
    name:      { type: String, required: true },
    html:      { type: String, required: true },
    variables: { type: [String], default: [] }, // e.g. ['{{firstName}}', '{{eventName}}']
    version:   { type: Number, default: 1 },
  },
  { timestamps: true }
);

export default mongoose.model('Template', templateSchema);
