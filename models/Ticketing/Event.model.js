import mongoose from 'mongoose';
// import slugify from 'slugify';

const eventSchema = new mongoose.Schema({
  organizer: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  basicInfo: {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200
    },
    description: {
      type: String,
      required: true
    },
    shortDescription: {
      type: String,
      maxlength: 500
    },
    tags: [{
      type: String,
      trim: true
    }],
    category: {
      type: String,
      enum: ['music', 'business', 'sports', 'arts', 'education', 'tech', 'social', 'other', 'food', 'technology', 'health', 'fashion', 'travel', 'film', 'charity'],
      default: null
    },
    date: {
      type: Date,
      required: true
    },
    endDate: Date,
    timezone: {
      type: String,
      required: true,
      default: 'GMT+5:30'
    },
    status: {
      type: String,
      enum: ['draft', 'published', 'cancelled', 'completed', 'postponed'],
      default: 'draft'
    }
  },
  recurring: {
    isRecurring: {
      type: Boolean,
      default: false
    },
    repeatPattern: {
      type: String,
      enum: ['once', 'daily', 'weekly', 'monthly', 'custom'],
      default: 'once'
    },
    selectedDates: [{
      type: Date
    }],
    timeMode: {
      type: String,
      enum: ['single', 'multiple'],
      default: 'single'
    },
    timeSlots: [{
      startTime: Date,
      endTime: Date
    }],
    parentEventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Event',
      default: null
    },
    isInstance: {
      type: Boolean,
      default: false
    }
  },
  location: {
    type: {
      type: String,
      enum: ['offline', 'online', 'hybrid'],
      required: true
    },
    venue: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Venue'
    },
    customVenue: {
      name: String,
      address: String,
      city: String,
      state: String,
      country: String,
      zipCode: String,
      coordinates: {
        lat: Number,
        lng: Number
      }
    },
    onlineEvent: {
      platform: {
        type: String,
        enum: ['zoom', 'google-meet', 'teams', 'youtube', 'custom']
      },
      meetingUrl: String,
      meetingId: String,
      passcode: String,
      instructions: String,
      integration: {
        type: {
          type: String,
          enum: ['zoom', 'google-meet']
        },
        accessToken: String,
        refreshToken: String,
        meetingSettings: mongoose.Schema.Types.Mixed
      }
    }
  },
  visibility: {
    isPublic: {
      type: Boolean,
      default: true
    },
    isListed: {
      type: Boolean,
      default: true
    },
    requiresApproval: {
      type: Boolean,
      default: false
    },
    accessCode: String,
    ageRestriction: Number
  },
  theme: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Theme'
  },
  customThemeOverrides: {
    primaryColor: String,
    secondaryColor: String,
    backgroundColor: String,
    customCSS: String,
    customJS: String
  },
  themeStyle: {
    themeName: { type: String, default: null },
    themeColor: { type: String, default: null },
    fontFamily: { type: String, default: null }
  },
  media: {
    coverImage: String,
    thumbnailImage: String,
    gallery: [{
      url: String,
      caption: String,
      order: Number
    }],
    videos: [{
      url: String,
      platform: String,
      thumbnail: String
    }]
  },
  ticketTypes: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'TicketType'
  }],
  currency: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Currency',
    required: true
  },
  attendees: [{
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    ticketType: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TicketType'
    },
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order'
    },
    status: {
      type: String,
      enum: ['confirmed', 'pending', 'cancelled', 'waitlisted', 'checked-in'],
      default: 'pending'
    },
    checkedInAt: Date
  }],
  capacity: {
    total: Number,
    sold: {
      type: Number,
      default: 0
    },
    remaining: Number
  },
  analytics: {
    views: {
      type: Number,
      default: 0
    },
    uniqueViews: {
      type: Number,
      default: 0
    },
    shares: {
      type: Number,
      default: 0
    },
    clicks: {
      type: Number,
      default: 0
    },
    conversionRate: Number,
    totalTicketsSold: {
      type: Number,
      default: 0
    },
    totalRevenue: {
      type: Number,
      default: 0
    },
    sourceTracking: [{
      source: String,
      visits: Number,
      conversions: Number
    }]
  },
  // Rating - quality score for the event
  rating: {
    average: {
      type: Number,
      min: 0,
      max: 5,
      default: 0
    },
    count: {
      type: Number,
      default: 0
    },
    source: {
      type: String,
      enum: ['reviews', 'admin', 'none'],
      default: 'none'
    }
  },
  seo: {
    metaTitle: String,
    metaDescription: String,
    metaKeywords: [String],
    slug: {
      type: String,
      unique: true
    },
    ogImage: String
  },
  settings: {
    emailConfirmation: {
      type: Boolean,
      default: true
    },
    allowRefunds: {
      type: Boolean,
      default: true
    },
    refundPolicy: String,
    termsAndConditions: String,
    customMessage: String,
    transferPolicy: {
      allowed: {
        type: Boolean,
        default: false
      },
      deadline: Date,
      fee: Number
    }
  },
  publishedAt: Date,
  featuredUntil: Date,
  isFeatured: {
    type: Boolean,
    default: false
  },
  // Interested users tracking
  interestedCount: {
    type: Number,
    default: 0
  },
  interestedBy: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  // Promoter module
  promotion: {
    enabled: {
      type: Boolean,
      default: false
    }
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes
eventSchema.index({ 'basicInfo.name': 'text', 'basicInfo.description': 'text' });
eventSchema.index({ 'basicInfo.date': 1 });
eventSchema.index({ 'basicInfo.status': 1 });
eventSchema.index({ 'seo.slug': 1 });
eventSchema.index({ organizer: 1 });
eventSchema.index({ 'location.type': 1 });
eventSchema.index({ 'visibility.isPublic': 1, 'visibility.isListed': 1 });

// // Virtual for checking if event has started
// eventSchema.virtual('hasStarted').get(function() {
//   return new Date() >= this.basicInfo.date;
// });

// // Virtual for checking if event has ended
// eventSchema.virtual('hasEnded').get(function() {
//   const endDate = this.basicInfo.endDate || this.basicInfo.date;
//   return new Date() > endDate;
// });

// // Virtual for checking if tickets are on sale
// eventSchema.virtual('ticketsOnSale').get(function() {
//   if (this.basicInfo.status !== 'published') return false;
//   if (this.hasEnded) return false;
//   return true;
// });

// // Generate slug before saving
// eventSchema.pre('save', async function(next) {
//   if (this.isModified('basicInfo.name')) {
//     const baseSlug = slugify(this.basicInfo.name, {
//       lower: true,
//       strict: true
//     });
    
//     // Check for existing slugs and make unique
//     let slug = baseSlug;
//     let count = 1;
    
//     while (await mongoose.models.Event.findOne({ 'seo.slug': slug, _id: { $ne: this._id } })) {
//       slug = `${baseSlug}-${count}`;
//       count++;
//     }
    
//     this.seo.slug = slug;
//   }
  
//   // Calculate remaining capacity
//   if (this.capacity.total) {
//     this.capacity.remaining = Math.max(0, this.capacity.total - this.capacity.sold);
//   }
  
//   // Set published date
//   if (this.basicInfo.status === 'published' && !this.publishedAt) {
//     this.publishedAt = new Date();
//   }
  
//   next();
// });

// // Method to increment view count
// eventSchema.methods.incrementViews = async function(isUnique = false) {
//   this.analytics.views += 1;
//   if (isUnique) {
//     this.analytics.uniqueViews += 1;
//   }
//   await this.save();
// };

// // Method to update ticket sales
// eventSchema.methods.updateTicketSales = async function(quantity, amount) {
//   this.analytics.totalTicketsSold += quantity;
//   this.analytics.totalRevenue += amount;
//   this.capacity.sold += quantity;
  
//   if (this.capacity.total) {
//     this.capacity.remaining = Math.max(0, this.capacity.total - this.capacity.sold);
//   }
  
//   // Calculate conversion rate
//   if (this.analytics.uniqueViews > 0) {
//     this.analytics.conversionRate = (this.analytics.totalTicketsSold / this.analytics.uniqueViews) * 100;
//   }
  
//   await this.save();
// };

// // Method to check if user can access event
// eventSchema.methods.canUserAccess = function(user, accessCode) {
//   // Check if user is the organizer FIRST (before any visibility checks)
//   // This allows organizers to always access their own events
//   if (user && this.organizer) {
//     const organizerId = this.organizer._id ? this.organizer._id.toString() : this.organizer.toString();
//     const userId = user._id.toString();
//     if (organizerId === userId) return true;
//   }

//   // Public events (including unlisted) are accessible to all via direct URL
//   // Unlisted events have isPublic=true but isListed=false
//   if (this.visibility.isPublic) return true;

//   // Check if user has purchased a ticket
//   if (user && this.attendees.some(a => a.user.toString() === user._id.toString())) return true;

//   // Check access code for private events
//   if (this.visibility.accessCode && accessCode === this.visibility.accessCode) return true;

//   return false;
// };

// // Method to get available tickets count
// eventSchema.methods.getAvailableTickets = async function() {
//   await this.populate('ticketTypes');
  
//   let totalAvailable = 0;
//   for (const ticketType of this.ticketTypes) {
//     if (ticketType.capacity.isUnlimited) {
//       return Infinity;
//     }
//     totalAvailable += ticketType.capacity.remaining || 0;
//   }
  
//   return totalAvailable;
// };

const Event = mongoose.model('Event', eventSchema);

export default Event;