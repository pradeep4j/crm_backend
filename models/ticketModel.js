import mongoose from 'mongoose';

const ticketSchema = new mongoose.Schema({
  // References
  order: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Order',
    required: true,
    index: true
  },
  ticketType: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'TicketType',
    required: true,
    index: true
  },
  event: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Event',
    required: true,
    index: true
  },
  purchaser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  organizerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User', // or 'Organizer' depending on your app
    required: true,
    index: true
  },

  // Ticket Information
  ticketNumber: {
    type: String,
    unique: true,
    required: true
  },

  // Attendee Information
  attendee: {
    name: {
      type: String,
      required: true
    },
    email: {
      type: String,
      required: true
    },
    phone: String,
    customFields: mongoose.Schema.Types.Mixed
  },

  // Pricing Information
  pricing: {
    originalPrice: {
      type: Number,
      required: true,
      min: 0
    },
    finalPrice: {
      type: Number,
      required: true,
      min: 0
    },
    currency: {
      type: String,
      required: true,
      default: 'AUD'
    }
  },

  // QR Code Information
  qrCode: {
    code: {
      type: String,
      unique: true,
      required: true,
      index: true
    },
    data: {
      type: String,
      required: true
      // JSON stringified data encoded in QR
    },
    qrDataUrl: {
      type: String,
      required: true
      // Base64 encoded QR code image (data:image/png;base64,...)
    },
    generatedAt: {
      type: Date,
      default: Date.now
    }
  },

  // Payment Status
  payment_status: {
    type: Number,
    enum: [0, 1],
    default: 0,
    required: true
    // 0 = not paid
    // 1 = paid (payment received in Stripe/PayPal/Google Pay)
  },

  // Scan/Check-in Status
  scan_status: {
    type: Number,
    default: 0,
    required: false
    // 0 = not scanned, 1 = scanned/checked-in
  },
  scannedAt: {
    type: Date
  },
  scannedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  scanLocation: {
    type: String
  },

  // Promo Code Reference
  promoCodeUsage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PromoCodeUsage',
    default: null
    // Tracks which promo code was applied (fixed or percentage discount)
  },

  // Ticket Status
  status: {
    type: String,
    enum: ['active', 'cancelled', 'refunded', 'transferred', 'expired'],
    default: 'active',
    index: true
  },

  // Transfer Information
  transferHistory: [{
    transferredFrom: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    transferredTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    transferredAt: Date,
    reason: String
  }],

  // Validation and Security
  isValid: {
    type: Boolean,
    default: true
  },
  invalidReason: String,

  // Metadata
  source: {
    type: String,
    enum: ['web', 'mobile', 'admin', 'api'],
    default: 'web'
  },
  metadata: mongoose.Schema.Types.Mixed,

  // Timestamps
  issuedAt: {
    type: Date,
    default: Date.now
  },
  expiresAt: Date,
  cancelledAt: Date,
  refundedAt: Date

}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes for performance
ticketSchema.index({ ticketNumber: 1 });
ticketSchema.index({ 'qrCode.code': 1 });
ticketSchema.index({ order: 1, event: 1 });
ticketSchema.index({ purchaser: 1, event: 1 });
ticketSchema.index({ event: 1, scan_status: 1 });
ticketSchema.index({ event: 1, payment_status: 1 });
ticketSchema.index({ status: 1 });
ticketSchema.index({ organizerId: 1, purchaser: 1, scan_status: 1 });

// Virtual to check if ticket is checked in
ticketSchema.virtual('isCheckedIn').get(function() {
  return this.scan_status === 1;
});

// Virtual to check if ticket is paid
ticketSchema.virtual('isPaid').get(function() {
  return this.payment_status === 1;
});

// Virtual to check if ticket is usable
ticketSchema.virtual('isUsable').get(function() {
  return this.isValid &&
         this.status === 'active' &&
         this.payment_status === 1 &&
         this.scan_status === 0 &&
         (!this.expiresAt || this.expiresAt > new Date());
});

// Method to check in ticket
ticketSchema.methods.checkIn = async function(scannedBy, location) {
  if (!this.isUsable) {
    throw new Error('Ticket is not valid for check-in');
  }

  if (this.scan_status === 1) {
    throw new Error('Ticket already scanned');
  }

  this.scan_status = 1;
  this.scannedAt = new Date();
  this.scannedBy = scannedBy;
  this.scanLocation = location;

  await this.save();
  return this;
};

// Method to cancel ticket
ticketSchema.methods.cancelTicket = async function(reason) {
  this.status = 'cancelled';
  this.cancelledAt = new Date();
  this.invalidReason = reason;
  this.isValid = false;

  await this.save();
  return this;
};

// Method to transfer ticket
ticketSchema.methods.transferTicket = async function(fromUser, toUser, reason) {
  this.transferHistory.push({
    transferredFrom: fromUser,
    transferredTo: toUser,
    transferredAt: new Date(),
    reason: reason
  });

  this.purchaser = toUser;
  this.status = 'transferred';

  await this.save();
  return this;
};

// Method to validate QR code
ticketSchema.methods.validateQRCode = function(scannedCode) {
  return this.qrCode.code === scannedCode && this.isValid;
};

// Static method to find ticket by QR code
ticketSchema.statics.findByQRCode = function(qrCode) {
  return this.findOne({ 'qrCode.code': qrCode });
};

// Static method to get event statistics
ticketSchema.statics.getEventStats = async function(eventId) {
  const stats = await this.aggregate([
    { $match: { event: mongoose.Types.ObjectId(eventId) } },
    {
      $group: {
        _id: null,
        totalTickets: { $sum: 1 },
        paidTickets: {
          $sum: { $cond: [{ $eq: ['$payment_status', 1] }, 1, 0] }
        },
        scannedTickets: {
          $sum: { $cond: [{ $eq: ['$scan_status', 1] }, 1, 0] }
        },
        activeTickets: {
          $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] }
        },
        cancelledTickets: {
          $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] }
        }
      }
    }
  ]);

  return stats[0] || {
    totalTickets: 0,
    paidTickets: 0,
    scannedTickets: 0,
    activeTickets: 0,
    cancelledTickets: 0
  };
};

export const Ticket = mongoose.model('Ticket', ticketSchema);
