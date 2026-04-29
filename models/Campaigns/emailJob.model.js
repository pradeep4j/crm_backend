import mongoose from 'mongoose';

const linkSchema = new mongoose.Schema({
  linkId: {
    type: String,
    required: true   // e.g. 'cta1', 'header_link', 'footer_unsubscribe'
  },
  originalUrl: {
    type: String,
    required: true
  },
  clicks: {
    type: Number,
    default: 0
  },
  lastClickedAt: {
    type: Date,
    default: null
  }
}, { _id: false });


const clickEventSchema = new mongoose.Schema({
  linkId:    { type: String, required: true },
  timestamp: { type: Date,   default: Date.now },
  ip:        { type: String, default: null },
  userAgent: { type: String, default: null },
  country:   { type: String, default: null }
}, { _id: false });


const emailJobSchema = new mongoose.Schema({

  // ===== Relations =====
  campaignId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Campaign',
    required: true,
    index: true
  },

  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true
  },

  fanProfileId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'FanProfile',
    default: null
  },

  // ===== Recipient =====
  // Store only the email address — do NOT store email body/template content
  // here. At 30–40 KB per email, storing content would bloat this collection.
  // Resolve the template at send-time from campaignId → templateId.
  to: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
    index: true
  },

  // ===== Delivery Status =====
  status: {
    type: String,
    enum: ['pending', 'sent', 'failed', 'bounced'],
    default: 'pending',
    index: true
  },

  // SES Message ID — returned by SES on successful send, used to correlate
  // SNS bounce/complaint/delivery notifications back to this job
  sesMessageId: {
    type: String,
    default: null,
    index: true   // needed for O(1) SNS webhook lookups
  },

  failureReason: {
    type: String,
    default: null
  },

  retryCount: {
    type: Number,
    default: 0
  },

  // ===== Open Tracking =====
  // Tracked via a 1×1 pixel image with a unique URL: /track/open/:jobId
  opened:   { type: Boolean, default: false },
  openedAt: { type: Date,    default: null  },

  // ===== Click Tracking =====
  // All href links in the email are rewritten at send-time to:
  // /track/click/:jobId/:linkId?redirect=<encodedOriginalUrl>
  // Click events are recorded here; email body is never stored.
  totalClicks: { type: Number, default: 0 },

  links: {
    type: [linkSchema],
    default: []
  },

  clickEvents: {
    type: [clickEventSchema],
    default: []
  },

  // ===== Timestamps =====
  createdAt: { type: Date, default: Date.now },
  sentAt:    { type: Date, default: null     }

}, {
  // Disable automatic timestamps — we manage createdAt/sentAt manually
  // to match the spec exactly
  timestamps: false
});


// ===== Indexes =====
emailJobSchema.index({ campaignId: 1, status: 1 });
emailJobSchema.index({ campaignId: 1, opened: 1 });
emailJobSchema.index({ organizationId: 1, createdAt: -1 });


// ===== Instance: record an open event =====
emailJobSchema.methods.recordOpen = async function () {
  if (this.opened) return this; // deduplicate — only first open counts
  this.opened   = true;
  this.openedAt = new Date();
  await this.save();

  // Bump campaign stat
  const { Campaign } = await import('./Campaign.js');
  await Campaign.updateOne({ _id: this.campaignId }, { $inc: { 'stats.opened': 1 } });

  return this;
};


// ===== Instance: record a click event =====
emailJobSchema.methods.recordClick = async function ({ linkId, ip, userAgent, country }) {
  const now = new Date();

  // Push raw event
  this.clickEvents.push({ linkId, timestamp: now, ip, userAgent, country });
  this.totalClicks += 1;

  // Update per-link counters
  const link = this.links.find(l => l.linkId === linkId);
  if (link) {
    link.clicks        += 1;
    link.lastClickedAt  = now;
  }

  await this.save();

  // Bump campaign stat (only first click per job contributes to unique clicks)
  const isFirstClick = this.clickEvents.length === 1;
  if (isFirstClick) {
    const { Campaign } = await import('./Campaign.js');
    await Campaign.updateOne({ _id: this.campaignId }, { $inc: { 'stats.clicked': 1 } });
  }

  return link?.originalUrl ?? null;
};


export const EmailJob = mongoose.models.EmailJob
  || mongoose.model('EmailJob', emailJobSchema);