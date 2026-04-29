import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const userSchema = new mongoose.Schema({
  email: {
    type: String,
    unique: true,
    sparse: true,
    lowercase: true,
    trim: true,
    match: [/^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/, 'Please enter a valid email']
  },
  phone: {
    type: String,
    unique: true,
    sparse: true,
    trim: true,
    match: [/^[+]?[(]?[0-9]{1,4}[)]?[-\s.]?[(]?[0-9]{1,4}[)]?[-\s.]?[0-9]{1,5}[-\s.]?[0-9]{1,5}$/, 'Please enter a valid phone number']
  },
  address: {
    city: String,
    state: String,
    country: String
  },
  password: {
    type: String,
    minlength: 6,
    select: false
  },
  authSettings: {
    authMethods: [{
      type: String,
      enum: ['password', 'oauth', 'otp']
    }],
    loginMethods: [{
      type: String,
      enum: ['email', 'phone']
    }],
    preferredLoginMethod: {
      type: String,
      enum: ['email', 'phone'],
      default: 'email'
    },
    passwordEnabled: {
      type: Boolean,
      default: true
    },
    otpEnabled: {
      type: Boolean,
      default: true
    }
  },
  // oauthProviders: [{
  //   provider: {
  //     type: String,
  //     enum: ['google', 'microsoft', 'github']
  //   },
  //   providerId: String,
  //   email: String,
  //   refreshToken: String
  // }],
  oauthProviders: [{
  provider: {
    type: String,
    enum: ['google', 'microsoft', 'github']
  },
  providerId:   String,
  email:        String,
  refreshToken: String,
 
  // ── NEW: needed by googleForms.service to build the OAuth2 client ──
  accessToken: {
    type:    String,
    default: null,
  },
  expiryDate: {
    type:    Number,   // ms epoch — matches google-auth-library's expiry_date
    default: null,
  },
}],
  otpData: {
    code: String,
    expiresAt: Date,
    verified: Boolean,
    attempts: {
      type: Number,
      default: 0
    },
    lastSentAt: Date
  },
  profile: {
    firstName: {
      type: String,
      trim: true
    },
    lastName: {
      type: String,
      trim: true
    },
    displayName: {
      type: String,
      trim: true
    },
    avatar: String,
    bio: {
      type: String,
      maxlength: 500
    },
    dateOfBirth: Date,
    socialLinks: {
      facebook: String,
      twitter: String,
      linkedin: String,
      instagram: String,
      website: String
    }
  },
  verification: {
    emailVerified: {
      type: Boolean,
      default: false
    },
    phoneVerified: {
      type: Boolean,
      default: false
    },
    emailVerificationToken: String,
    phoneVerificationToken: String,
    emailVerifiedAt: Date,
    phoneVerifiedAt: Date
  },
  twoFactor: {
    enabled: {
      type: Boolean,
      default: false
    },
    secret: {
      type: String,
      select: false  // Don't return secret by default
    },
    backupCodes: {
      type: [String],
      select: false  // Don't return backup codes by default
    },
    verifiedAt: Date
  },
  accountStatus: {
    isActive: {
      type: Boolean,
      default: true
    },
    isComplete: {
      type: Boolean,
      default: false
    },
    onboardingStep: {
      type: Number,
      default: 0
    },
    lastLoginAt: Date,
    lastActivityAt: Date
  },
  role: {
    type: String,
    enum: ['user', 'organizer', 'admin'],
    default: 'user'
  },
  preferences: {
    notifications: {
      email: {
        type: Boolean,
        default: true
      },
      sms: {
        type: Boolean,
        default: false
      },
      push: {
        type: Boolean,
        default: true
      }
    },
    privacy: {
      profilePublic: {
        type: Boolean,
        default: true
      },
      showAttendingEvents: {
        type: Boolean,
        default: true
      }
    },
    timezone: {
      type: String,
      default: 'GMT+5:30'
    },
    language: {
      type: String,
      default: 'en'
    },
    currency: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Currency'
    }
  },
  stripeCustomerIds: [{
    organizerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    customerId: {
      type: String,
      required: true
    }
  }],
  // Platform-level Stripe customer ID for attendees (not per-organizer)
  stripeCustomerId: {
    type: String,
    default: null
  },
  // Stripe Connect fields for organizers
  stripeConnect: {
    accountId: {
      type: String,
      default: null
    },
    accountStatus: {
      type: String,
      enum: ['not_connected', 'pending', 'onboarding', 'active', 'restricted', 'disabled'],
      default: 'not_connected'
    },
    chargesEnabled: {
      type: Boolean,
      default: false
    },
    payoutsEnabled: {
      type: Boolean,
      default: false
    },
    detailsSubmitted: {
      type: Boolean,
      default: false
    },
    onboardedAt: {
      type: Date,
      default: null
    },
    country: {
      type: String,
      default: 'AU'
    },
    businessType: {
      type: String,
      enum: ['individual', 'company', 'non_profit', 'government_entity'],
      default: 'individual'
    }
  },
  organization: {
    // Phase 1: Basic Information
    organizationName: String,
    legalBusinessName: String,
    organizationType: {
      type: String,
      enum: ['Individual', 'Company', 'Non-profit', 'Government', 'Educational Institution', 'Community Organization', 'Other']
    },
    registrationNumber: String,
    taxId: String,
    website: String,
    yearEstablished: Number,

    // Contact Information
    primaryEmail: String,
    phone: String,
    supportEmail: String,
    fullAddress: String, // Full formatted address from Geoapify autocomplete
    address: {
      street: String,
      city: String,
      state: String,
      postalCode: String,
      country: String
    },

    // Branding
    logo: String,
    coverImage: String,
    promoterImage: String, // Image displayed on promoter public page header
    brandColors: {
      primary: {
        type: String,
        default: '#8A66FF'
      },
      secondary: {
        type: String,
        default: '#6F44FF'
      }
    },
    tagline: {
      type: String,
      maxlength: 100
    },
    about: {
      type: String,
      maxlength: 1000
    },

    // Phase 2: Social Media
    socialLinks: {
      facebook: String,
      twitter: String,
      instagram: String,
      linkedin: String,
      youtube: String,
      tiktok: String
    },

    // Event Preferences
    defaultEventCategory: String,
    defaultTimezone: String,
    defaultVisibility: {
      type: String,
      enum: ['public', 'private'],
      default: 'public'
    },
    defaultCurrency: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Currency'
    },
    defaultRefundPolicy: String,
    defaultTerms: String,

    // Phase 3: Verification & Trust
    verificationStatus: {
      type: String,
      enum: ['pending', 'verified', 'rejected'],
      default: 'pending'
    },
    verificationDocuments: [{
      type: String,
      url: String,
      uploadedAt: {
        type: Date,
        default: Date.now
      }
    }],

    // Display & SEO
    slug: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true
    },
    metaDescription: {
      type: String,
      maxlength: 160
    },
    keywords: [String]
  },
  createdEvents: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Event'
  }],
  purchasedOrders: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Order'
  }],
  savedEvents: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Event'
  }],
  savedExternalEvents: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ScrapedEvent'
  }],
  // Interested events (marked with star)
  interestedEvents: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Event'
  }],
  interestedExternalEvents: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ScrapedEvent'
  }],
  // Track external events accessed by authenticated users (for analytics)
  externalEventsAccessed: [{
    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ScrapedEvent'
    },
    accessedAt: {
      type: Date,
      default: Date.now
    },
    source: {
      type: String,
      default: 'eventbrite'
    }
  }],
  following: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  followers: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  refreshTokens: [{
    token: String,
    createdAt: {
      type: Date,
      default: Date.now,
      expires: 30 * 24 * 60 * 60 // 30 days
    }
  }],
  isDeleted: {
    type: Boolean,
    default: false
  },
  deletedAt: {
    type: Date
  },
  resetPasswordToken: String,
  resetPasswordExpires: Date
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes
userSchema.index({ email: 1 });
userSchema.index({ phone: 1 });
userSchema.index({ 'profile.displayName': 'text', 'profile.firstName': 'text', 'profile.lastName': 'text' });

// Virtual for full name
userSchema.virtual('fullName').get(function() {
  if (this.profile.firstName && this.profile.lastName) {
    return `${this.profile.firstName} ${this.profile.lastName}`;
  }
  return this.profile.displayName || this.email || this.phone;
});

// Hash password before saving
userSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();
  
  try {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error) {
    next(error);
  }
});

// Compare password
userSchema.methods.comparePassword = async function(candidatePassword) {
  if (!this.password) return false;
  return await bcrypt.compare(candidatePassword, this.password);
};

// Alias for matchPassword (for compatibility)
userSchema.methods.matchPassword = async function(candidatePassword) {
  return this.comparePassword(candidatePassword);
};

// Generate JWT token
userSchema.methods.generateAuthToken = function() {
  return jwt.sign(
    { 
      _id: this._id,
      email: this.email,
      role: this.role
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRE || '7d' }
  );
};

// Generate refresh token
userSchema.methods.generateRefreshToken = function() {
  const refreshToken = jwt.sign(
    { _id: this._id },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: process.env.JWT_REFRESH_EXPIRE || '30d' }
  );
  
  this.refreshTokens.push({ token: refreshToken });
  return refreshToken;
};

// Verify refresh token
userSchema.methods.verifyRefreshToken = function(token) {
  const tokenExists = this.refreshTokens.some(rt => rt.token === token);
  if (!tokenExists) return false;
  
  try {
    jwt.verify(token, process.env.JWT_REFRESH_SECRET);
    return true;
  } catch (error) {
    // Remove expired token
    this.refreshTokens = this.refreshTokens.filter(rt => rt.token !== token);
    return false;
  }
};

// Generate OTP
userSchema.methods.generateOTP = function() {
  // TEMPORARILY DISABLED: Check if OTP was sent recently (rate limiting - 1 minute cooldown)
  // if (this.otpData && this.otpData.lastSentAt) {
  //   const timeSinceLastSent = Date.now() - new Date(this.otpData.lastSentAt).getTime();
  //   const oneMinute = 60 * 1000;

  //   if (timeSinceLastSent < oneMinute) {
  //     const secondsRemaining = Math.ceil((oneMinute - timeSinceLastSent) / 1000);
  //     throw new Error(`Please wait ${secondsRemaining} seconds before requesting another OTP`);
  //   }
  // }

  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  this.otpData = {
    code: otp,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 minutes
    verified: false,
    attempts: 0,
    lastSentAt: new Date()
  };
  return otp;
};

// Verify OTP
userSchema.methods.verifyOTP = function(code) {
  if (!this.otpData || !this.otpData.code) return false;
  if (this.otpData.expiresAt < new Date()) return false;
  if (this.otpData.attempts >= 5) return false;
  
  this.otpData.attempts += 1;
  
  if (this.otpData.code === code) {
    this.otpData.verified = true;
    return true;
  }
  return false;
};

// Check if profile is complete
userSchema.methods.checkProfileComplete = function() {
  const required = [
    this.profile.firstName,
    this.profile.lastName,
    this.email || this.phone
  ];
  
  this.accountStatus.isComplete = required.every(field => field);
  return this.accountStatus.isComplete;
};

export const User = mongoose.models.User || mongoose.model("User", userSchema);

// export default User;