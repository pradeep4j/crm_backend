import mongoose from 'mongoose';

const { Schema } = mongoose;

const formResponseSchema = new Schema(
  {
    formId: {
      type: Schema.Types.ObjectId,
      ref: 'Form',
      required: true,
    },
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
    },
    respondent: {
        type: String,
        trim: true,
        lowercase: true,
        default: null,
      },
    // Using a Map with Mixed types allows you to store dynamic field IDs 
    // as keys (e.g., "f1") and strings, arrays, or booleans as values.
    data: {
      type: Map,
      of: Schema.Types.Mixed,
      required: true,
    },
    status: {
      type: String,
      enum: ['completed', 'partial'],
      default: 'completed',
    },
    metadata: {
      startedAt: {
        type: Date,
      },
      submittedAt: {
        type: Date,
      },
      timeTakenSeconds: {
        type: Number,
        min: 0,
      },
    },
    isArchived: {
      type: Boolean,
      default: false,
    },
  },
  {
    // Automatically handles createdAt and updatedAt
    timestamps: true, 
  }
);

// --- Indexes for Query Performance ---

// 1. Compound index for fetching a specific form's responses chronologically
formResponseSchema.index({ formId: 1, 'metadata.submittedAt': -1 });

// 2. Index for querying total organization usage/metrics
formResponseSchema.index({ organizationId: 1 });

// 3. Sparse index for finding a logged-in user's past submissions
// Sparse ensures it only indexes documents where userId actually exists
formResponseSchema.index({ 'respondent.userId': 1 }, { sparse: true });

const FormResponse = mongoose.models.FormResponse || mongoose.model('FormResponse', formResponseSchema);

export default FormResponse;