import mongoose from 'mongoose';

const fanProfileSchema = new mongoose.Schema({
  // Multi-tenant isolation
  organizerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User', // organizer
    required: true,
    index: true
  },

  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: false,
    index: true
  },

  // ===== Snapshot Identity (for faster CRM table queries) =====
  email: { type: String, lowercase: true },
  phone: String,
  displayName: String,
  
  // Added Demographic Data
  dob: { 
    type: Date,
    index: true // Useful if you want to filter by age ranges
  },
  gender: { 
    type: String, 
    enum: ['Male', 'Female', 'Non-binary', 'Other', 'Prefer not to say'] 
  },
  
  // Grouped Location Data
  location: {
    city: { type: String },
    state: { type: String },
    country: { type: String }
  },

  // ===== CRM Metadata =====
  source: {
    type: String,
    enum: [
      'ticket_purchase',
      'presale_registration',
      'competition',
      'waitlist',
      'newsletter',
      'import',
      'manual'
    ],
    index: true
  },

  // ===== Granular History (Bounded) =====
  orders: [{
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    orderNumber: String,
    amount: Number,
    currency: { type: String, default: 'USD' },
    purchasedAt: { type: Date, default: Date.now },
    status: { type: String, enum: ['completed', 'refunded', 'disputed'] }
  }],

  eventsAttended: [{
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event' },
    eventName: String,       
    attendedAt: Date,        
    ticketTier: String,      
    didScanIn: { type: Boolean, default: false } 
  }],

  tags: [{
    type: String,
    index: true
  }],

  customFields: {
    type: Map,
    of: mongoose.Schema.Types.Mixed
  },

  notes: [{
    content: String,
    createdAt: { type: Date, default: Date.now }
  }],

  // ===== Consent Tracking =====
  consent: {
    emailOptIn: { type: Boolean, default: true, index: true },
    smsOptIn: { type: Boolean, default: false, index: true },
    consentedAt: Date
  },

  // ===== Aggregated Metrics (Precomputed) =====
  metrics: {
    totalSpent: { type: Number, default: 0, index: true },
    totalOrders: { type: Number, default: 0 },
    lastPurchaseAt: { type: Date, index: true },

    totalEventsAttended: { type: Number, default: 0 },
    lastEventAttendedAt: Date,

    engagementScore: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
      index: true
    },

    churnRisk: {
      type: Number,
      default: 0,
      min: 0,
      max: 1,
      index: true
    },

    lifetimeValue: {
      type: Number,
      default: 0,
      index: true
    }
  },

  // ===== RFM Snapshot =====
  rfm: {
    recency: { type: Number, index: true },
    frequency: { type: Number },
    monetary: { type: Number }
  },

  // Soft delete
  isDeleted: { type: Boolean, default: false, index: true }

}, {
  timestamps: true
});

// // Prevent duplicate FanProfiles per organizer
// fanProfileSchema.index(
//   { organizerId: 1, userId: 1 },
//   { unique: true }
// );

// Prevent duplicate FanProfiles per organizer ONLY if they have a userId
fanProfileSchema.index(
  { organizerId: 1, userId: 1 },
  { 
    unique: true, 
    partialFilterExpression: { userId: { $type: 'objectId' } } 
  }
);

// Optional but recommended: Prevent duplicate emails per organizer
fanProfileSchema.index(
  { organizerId: 1, email: 1 },
  { 
    unique: true, 
    partialFilterExpression: { email: { $type: 'string' } } 
  }
);

// Fast segmentation queries
fanProfileSchema.index({ organizerId: 1, 'metrics.engagementScore': -1 });
fanProfileSchema.index({ organizerId: 1, 'metrics.lifetimeValue': -1 });
fanProfileSchema.index({ organizerId: 1, 'metrics.totalSpent': -1 });
fanProfileSchema.index({ organizerId: 1, tags: 1 });
fanProfileSchema.index({ organizerId: 1, gender: 1 }); // Added for demographic filtering

// For dashboard filters (Updated for the new location object)
fanProfileSchema.index({ organizerId: 1, source: 1 });
fanProfileSchema.index({ organizerId: 1, 'location.city': 1, 'location.country': 1 });

// Text search for CRM table
fanProfileSchema.index({
  displayName: 'text',
  email: 'text'
});

export const FanProfile = mongoose.models.FanProfile || mongoose.model("FanProfile", fanProfileSchema);