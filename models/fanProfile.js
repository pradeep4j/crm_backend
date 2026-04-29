import mongoose from 'mongoose';

const fanProfileSchema = new mongoose.Schema({
  // ===== Multi-tenant isolation =====
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true
  },

  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: false
  },

  // ===== Snapshot Identity (denormalized for fast CRM table queries) =====
  // Synced from User model via background job or post-save hook
  email: { 
    type: String, 
    lowercase: true,
    trim: true
  },

  emails: [{
    type: String,
    lowercase: true,
    trim: true
  }],

  phone: {
    type: String,
    trim: true
  },

  phones: [{
    type: String,
    trim: true
  }],

  displayName: String,

  // ===== Demographics =====
  dob: Date,
  gender: {
    type: String,
    enum: ['male', 'female', 'non-binary', 'other', 'prefer_not_to_say']
  },
  location: [{
    city: String,
    state: String,
    country: String,
    isPrimary: Boolean
  }],

  // ===== CRM Metadata =====
  source: String,

  status: {
    type: String,
    enum: [
      // Top of Funnel (Lead Stage)
      'new_lead',
      'waitlisted',
      'imported',

      // Middle of Funnel (Outreach & Engagement)
      'attempted_contact',
      'contacted',
      'in_communication',
      'nurturing',
      'follow_up_scheduled',
      'zoho_import',
      `mgl_import`,

      // Bottom of Funnel (Decision & Conversion)
      'interested',
      'payment_pending',
      'booked',

      // Post-Conversion (Event Lifecycle)
      'booked_from_migration',
      'attended',
      'no_show',
      'refund_requested',

      // Closed / Dead Pipeline
      'not_interested',
      'unqualified',
      'do_not_contact'
    ],
    default: 'new_lead',
    index: true // Highly recommended to index this for fast CRM filtering
  },

  hasAttended: { type: Boolean, default: false },
  vip: { type: Boolean, default: false },

  // ===== Tags & Custom Data =====
  tags: [String],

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
    emailOptIn: { type: Boolean, default: true },
    smsOptIn: { type: Boolean, default: true },
    whatsappOptIn: { type: Boolean, default: true },
    consentedAt: Date
  },

  // ===== Precomputed Metrics =====
  metrics: {
    totalSpent: { type: Number, default: 0 },
    totalOrders: { type: Number, default: 0 },
    lastPurchaseAt: Date,

    totalEventsAttended: { type: Number, default: 0 },
    lastEventAttendedAt: Date,

    // Engagement: 0-100 composite score (recency + frequency + spend weight)
    engagementScore: {
      type: Number,
      default: 0,
      min: 0,
      max: 100
    },

    // Churn probability: 0.0 (no risk) to 1.0 (certain churn)
    churnRisk: {
      type: Number,
      default: 0,
      min: 0,
      max: 1
    },

    // Timestamp of last metrics recalculation
    recalculatedAt: Date
  },

  // ===== RFM Scoring (Bucketed 1-5, NOT raw values) =====
  rfm: {
    recency: { type: Number, min: 1, max: 5 },
    frequency: { type: Number, min: 1, max: 5 },
    monetary: { type: Number, min: 1, max: 5 },
    compositeScore: {
      type: Number,
      min: 3,
      max: 15
      // recency + frequency + monetary
    },
    segment: {
      type: String,
      enum: [
        'champion',         // R:5 F:5 M:5 — Best fans, buy often, spend big
        'loyal',            // R:4-5 F:4-5 M:3-5 — Consistent repeat buyers
        'potential_loyal',  // R:4-5 F:2-3 M:2-3 — Recent, moderate activity
        'recent',           // R:5 F:1 M:1-2 — Just showed up, single purchase
        'promising',        // R:3-4 F:1-2 M:1-2 — Some interest, needs nurture
        'needs_attention',  // R:3 F:3-4 M:3-4 — Were good, slowing down
        'about_to_sleep',   // R:2-3 F:2-3 M:2-3 — Fading, act now
        'at_risk',          // R:1-2 F:4-5 M:4-5 — Were loyal, gone quiet
        'hibernating',      // R:1-2 F:1-2 M:1-2 — Long gone, low value
        'lost'              // R:1 F:1 M:1 — Completely disengaged
      ]
    },
    calculatedAt: Date
  },

  // ===== Sync Tracking =====
  lastSyncedAt: { type: Date, default: Date.now },

  // Soft delete attribute
  deletedAt: { 
    type: Date, 
    default: null 
  }

}, {
  timestamps: true
});


// ===== Indexes =====

// Uniqueness: one fan profile per user per organizer (only if userId exists)
fanProfileSchema.index(
  { organizationId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { userId: { $exists: true }, deletedAt: null } }
);

fanProfileSchema.index(
  { organizationId: 1, email: 1 },
  { 
    unique: true, 
    partialFilterExpression: { 
      // 🔥 Only index if the email is an actual string with 1+ characters
      email: { $gt: "" }, 
      deletedAt: null 
    } 
  }
);

fanProfileSchema.index(
  { organizationId: 1, emails: 1 }
);

fanProfileSchema.index(
  { organizationId: 1, phone: 1 }
);

fanProfileSchema.index(
  { organizationId: 1, phones: 1 }
);

// CRM table: sort/filter by engagement, spend, recency
fanProfileSchema.index({ organizationId: 1, 'metrics.engagementScore': -1 });
fanProfileSchema.index({ organizationId: 1, 'metrics.totalSpent': -1 });
fanProfileSchema.index({ organizationId: 1, 'metrics.lastPurchaseAt': -1 });

// Segmentation filters
fanProfileSchema.index({ organizationId: 1, tags: 1 });
fanProfileSchema.index({ organizationId: 1, source: 1 });
fanProfileSchema.index({ organizationId: 1, 'rfm.segment': 1 });
fanProfileSchema.index({ organizationId: 1, 'location.city': 1, 'location.country': 1 });

// Text search for CRM search bar
fanProfileSchema.index({ displayName: 'text', email: 'text' });


// ===== Static: Recalculate metrics from Order/Ticket collections =====
fanProfileSchema.statics.recalcMetrics = async function (fanProfileId) {
  const fan = await this.findById(fanProfileId);
  if (!fan || !fan.userId) return null;

  const Order = mongoose.model('Order');
  const Ticket = mongoose.model('Ticket');

  // Get all event IDs owned by this organizer
  const User = mongoose.model('User');
  const organizer = await User.findById(fan.organizationId).select('createdEvents');
  const orgEventIds = organizer?.createdEvents || [];

  // Aggregate order metrics
  const [orderStats] = await Order.aggregate([
    {
      $match: {
        purchaser: fan.userId,
        event: { $in: orgEventIds },
        status: 'confirmed'
      }
    },
    {
      $group: {
        _id: null,
        totalSpent: { $sum: '$pricing.total' },
        totalOrders: { $sum: 1 },
        lastPurchaseAt: { $max: '$confirmedAt' }
      }
    }
  ]);

  // Count scanned-in tickets (events actually attended)
  const [attendStats] = await Ticket.aggregate([
    {
      $match: {
        purchaser: fan.userId,
        event: { $in: orgEventIds },
        scan_status: 1
      }
    },
    {
      $group: {
        _id: null,
        totalEventsAttended: { $addToSet: '$event' },
        lastEventAttendedAt: { $max: '$scannedAt' }
      }
    }
  ]);

  fan.metrics.totalSpent = orderStats?.totalSpent || 0;
  fan.metrics.totalOrders = orderStats?.totalOrders || 0;
  fan.metrics.lastPurchaseAt = orderStats?.lastPurchaseAt || null;
  fan.metrics.totalEventsAttended = attendStats?.totalEventsAttended?.length || 0;
  fan.metrics.lastEventAttendedAt = attendStats?.lastEventAttendedAt || null;
  fan.metrics.recalculatedAt = new Date();

  await fan.save();
  return fan;
};

fanProfileSchema.pre('save', function(next) {

  if (this.email) {
    this.email = this.email.toLowerCase();
  }

  if (this.emails?.length) {
    this.emails = [...new Set(this.emails.map(e => e.toLowerCase()))];
  }

  if (this.phones?.length) {
    this.phones = [...new Set(this.phones)];
  }

  next();
});

// ===== Static: Assign RFM scores for all fans of an organizer =====
fanProfileSchema.statics.recalcRFM = async function (organizationId) {
  const fans = await this.find({ organizationId, isDeleted: false, userId: { $exists: true } });
  if (!fans.length) return [];

  const now = new Date();

  // Collect raw values for quintile calculation
  const rawData = fans.map(fan => ({
    _id: fan._id,
    daysSinceLastPurchase: fan.metrics.lastPurchaseAt
      ? Math.floor((now - fan.metrics.lastPurchaseAt) / (1000 * 60 * 60 * 24))
      : 9999,
    frequency: fan.metrics.totalOrders || 0,
    monetary: fan.metrics.totalSpent || 0
  }));

  // Calculate quintile boundaries
  const getQuintiles = (arr) => {
    const sorted = [...arr].sort((a, b) => a - b);
    return [0.2, 0.4, 0.6, 0.8].map(p => sorted[Math.floor(p * sorted.length)] || 0);
  };

  const freqValues = rawData.map(d => d.frequency);
  const monValues = rawData.map(d => d.monetary);
  const freqQ = getQuintiles(freqValues);
  const monQ = getQuintiles(monValues);

  const toBucket = (value, quintiles) => {
    if (value <= quintiles[0]) return 1;
    if (value <= quintiles[1]) return 2;
    if (value <= quintiles[2]) return 3;
    if (value <= quintiles[3]) return 4;
    return 5;
  };

  const recencyBucket = (days) => {
    if (days <= 30) return 5;
    if (days <= 90) return 4;
    if (days <= 180) return 3;
    if (days <= 365) return 2;
    return 1;
  };

  const segmentFromRFM = (r, f, m) => {
    const score = r + f + m;
    if (r >= 5 && f >= 5 && m >= 5) return 'champion';
    if (r >= 4 && f >= 4 && m >= 3) return 'loyal';
    if (r >= 4 && f <= 3 && m <= 3) return 'potential_loyal';
    if (r >= 5 && f === 1) return 'recent';
    if (r >= 3 && f <= 2 && m <= 2) return 'promising';
    if (r === 3 && f >= 3 && m >= 3) return 'needs_attention';
    if (r <= 3 && r >= 2 && f <= 3 && f >= 2) return 'about_to_sleep';
    if (r <= 2 && f >= 4) return 'at_risk';
    if (score <= 5) return 'hibernating';
    return 'lost';
  };

  // Bulk update all fans
  const bulkOps = rawData.map(d => {
    const r = recencyBucket(d.daysSinceLastPurchase);
    const f = toBucket(d.frequency, freqQ);
    const m = toBucket(d.monetary, monQ);

    return {
      updateOne: {
        filter: { _id: d._id },
        update: {
          $set: {
            'rfm.recency': r,
            'rfm.frequency': f,
            'rfm.monetary': m,
            'rfm.compositeScore': r + f + m,
            'rfm.segment': segmentFromRFM(r, f, m),
            'rfm.calculatedAt': now
          }
        }
      }
    };
  });

  await this.bulkWrite(bulkOps);
  return bulkOps.length;
};


// ===== Static: Sync snapshot fields from User model =====
fanProfileSchema.statics.syncFromUser = async function (userId) {
  const User = mongoose.model('User');
  const user = await User.findById(userId).select(
    'email phone profile.displayName profile.dateOfBirth address'
  );
  if (!user) return 0;

  const result = await this.updateMany(
    { userId, isDeleted: false },
    {
      $set: {
        email: user.email || undefined,
        phone: user.phone || undefined,
        displayName: user.profile?.displayName
          || [user.profile?.firstName, user.profile?.lastName].filter(Boolean).join(' ')
          || undefined,
        dob: user.profile?.dateOfBirth || undefined,
        'location.city': user.address?.city || undefined,
        'location.state': user.address?.state || undefined,
        'location.country': user.address?.country || undefined,
        lastSyncedAt: new Date()
      }
    }
  );

  return result.modifiedCount;
};


export const FanProfile = mongoose.models.FanProfile
  || mongoose.model('FanProfile', fanProfileSchema);
