import mongoose from 'mongoose';

const audienceFilterSchema = new mongoose.Schema({
  // RFM-based targeting
  rfmSegments: [{
    type: String,
    enum: [
      'champion', 'loyal', 'potential_loyal', 'recent', 'promising',
      'needs_attention', 'about_to_sleep', 'at_risk', 'hibernating', 'lost'
    ]
  }],

  // Status-based targeting
  statuses: [{
    type: String,
    enum: [
      'new_lead', 'waitlisted', 'imported', 'attempted_contact', 'contacted',
      'in_communication', 'nurturing', 'follow_up_scheduled', 'zoho_import',
      'interested', 'payment_pending', 'booked', 'attended', 'no_show',
      'refund_requested', 'not_interested', 'unqualified', 'do_not_contact'
    ]
  }],

  // Tag-based targeting
  tags: [String],

  // Location targeting
  locations: [{
    city: String,
    state: String,
    country: String
  }],

  // Engagement score range
  engagementScore: {
    min: { type: Number, min: 0, max: 100 },
    max: { type: Number, min: 0, max: 100 }
  },

  // Spend range
  totalSpent: {
    min: Number,
    max: Number
  },

  // Consent: only email opt-ins are targeted by default
  requireEmailOptIn: { type: Boolean, default: true }
}, { _id: false });


const campaignSchema = new mongoose.Schema({

  // ===== Multi-tenant =====
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true
  },

  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  // ===== Campaign Identity =====
  name: {
    type: String,
    required: true,
    trim: true
  },

  description: {
    type: String,
    trim: true
  },

  // ===== Email Content =====
  // Subject line and sender info are stored here.
  // Full HTML template body is NOT stored in this document to keep it lean.
  // Template Designer (planned) will manage template storage separately.
  subject: {
    type: String,
    required: true,
    trim: true
  },

  previewText: {
    type: String,
    trim: true
  },

  fromName: {
    type: String,
    required: true,
    trim: true
  },

  fromEmail: {
    type: String,
    required: true,
    lowercase: true,
    trim: true
  },

  replyTo: {
    type: String,
    lowercase: true,
    trim: true
  },

  // ===== Template Reference (for future Template Designer) =====
  // When the Template Designer is built, populate this field.
  templateId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'EmailTemplate',     // model does not exist yet — reserved
    default: null
  },

  // ===== Audience =====
  audienceFilter: {
    type: audienceFilterSchema,
    default: {}
  },

  // Resolved recipient count (computed at job creation time)
  recipientCount: {
    type: Number,
    default: 0
  },

  // ===== Scheduling =====
  scheduledAt: {
    type: Date,
    default: null   // null = send immediately on launch
  },

  // ===== Lifecycle =====
  status: {
    type: String,
    enum: ['draft', 'scheduled', 'sending', 'paused', 'completed', 'cancelled', 'failed'],
    default: 'draft',
    index: true
  },

  // ===== Delivery Stats (aggregated, kept in sync by job workers) =====
  stats: {
    pending:   { type: Number, default: 0 },
    sent:      { type: Number, default: 0 },
    failed:    { type: Number, default: 0 },
    bounced:   { type: Number, default: 0 },
    opened:    { type: Number, default: 0 },
    clicked:   { type: Number, default: 0 },
    // Rates are derived — not stored, but can be computed on read
  },

  // Timestamps for lifecycle events
  launchedAt:   { type: Date, default: null },
  completedAt:  { type: Date, default: null },
  cancelledAt:  { type: Date, default: null },

  // Soft delete
  deletedAt: { type: Date, default: null }

}, { timestamps: true });


// ===== Indexes =====
campaignSchema.index({ organizationId: 1, status: 1 });
campaignSchema.index({ organizationId: 1, scheduledAt: 1 });
campaignSchema.index({ organizationId: 1, createdAt: -1 });


export const Campaign = mongoose.models.Campaign
  || mongoose.model('Campaign', campaignSchema);