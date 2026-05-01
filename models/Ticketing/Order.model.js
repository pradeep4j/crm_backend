import mongoose from 'mongoose';
import QRCode from 'qrcode';
import { v4 as uuidv4 } from 'uuid';
// import { EVENT_PAYOUT_HOLD_DAYS } from '../controllers/stripeConnect.controller.js';

const orderSchema = new mongoose.Schema({
  orderNumber: {
    type: String,
    unique: true,
    required: false // Will be auto-generated in pre-save hook
  },
  purchaser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: false // Optional to support guest checkout
  },
  guestInfo: {
    firstName: String,
    lastName: String,
    email: String
  },
  event: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Event',
    required: true
  },
  // Ticket items in order (for order summary)
  ticketItems: [{
    ticketType: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TicketType',
      required: true
    },
    ticketTypeName: {
      type: String,
      trim: true
    },
    quantity: {
      type: Number,
      required: true,
      min: 1
    },
    pricePerTicket: {
      type: Number,
      required: true,
      min: 0
    },
    subtotal: {
      type: Number,
      required: true,
      min: 0
    },
    groupSize: {
      type: Number,
      default: 1,
      min: 1
    }
  }],
  // References to actual Ticket documents (generated after payment)
  tickets: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Ticket'
  }],
  pricing: {
    subtotal: {
      type: Number,
      required: true,
      min: 0
    },
    serviceFee: {
      type: Number,
      default: 0
    },
    processingFee: {
      type: Number,
      default: 0
    },
    tax: {
      type: Number,
      default: 0
    },
    discount: {
      type: Number,
      default: 0
    },
    total: {
      type: Number,
      required: true,
      min: 0
    },
    currency: {
      type: String,
      required: true
    }
  },
  payment: {
    method: {
      type: String,
      enum: ['card', 'paypal', 'free', 'offline', 'other'],
      required: true
    },
    // Payment flow: 'connect' (Stripe Connect - TixMojo collects fee) or 'direct' (organizer's direct Stripe keys)
    paymentMethod: {
      type: String,
      enum: ['connect', 'direct'],
      default: 'direct'
    },
    status: {
      type: String,
      enum: ['pending', 'processing', 'completed', 'failed', 'refunded', 'partially_refunded'],
      default: 'pending'
    },
    transactionId: String,
    stripePaymentIntentId: String,
    stripeChargeId: String,
    stripeConnectAccountId: String, // Organizer's Connect account ID (for Connect payments)
    applicationFeeAmount: Number, // TixMojo's fee collected (for Connect payments)
    paypalOrderId: String,
    paidAt: Date,
    refundedAt: Date,
    refundAmount: Number,
    failureReason: String
  },
  status: {
    type: String,
    enum: ['pending', 'confirmed', 'cancelled', 'refunded', 'expired'],
    default: 'pending'
  },
  qrCode: {
    code: {
      type: String,
      unique: true
    },
    image: String // Base64 encoded QR code image
  },
  notes: String,
  specialRequests: String,
  promoCode: {
    promoCodeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PromoCode'
    },
    code: String,
    discount: Number,
    type: {
      type: String,
      enum: ['percentage', 'fixed']
    }
  },
  // Tracking module fields for marketing attribution
  trackingCode: {
    type: String,
    trim: true
  },
  trackingId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'TrackingModule'
  },
  // Promoter tracking fields
  promoterId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Promoter'
  },
  promoterCode: {
    type: String,
    trim: true
  },
  // Promoter commission details (calculated at checkout)
  promoterCommission: {
    amount: {
      type: Number,
      default: 0
    },
    type: {
      type: String,
      enum: ['percentage', 'fixed']
    },
    value: {
      type: Number,
      default: 0
    },
    status: {
      type: String,
      enum: ['none', 'pending', 'paid', 'cancelled'],
      default: 'none'
    },
    originalAmount: {
      type: Number,
      default: null
    }
  },
  source: {
    type: String,
    enum: ['web', 'mobile', 'admin', 'api'],
    default: 'web'
  },
  ipAddress: String,
  userAgent: String,
  metadata: mongoose.Schema.Types.Mixed,
  confirmedAt: Date,
  cancelledAt: Date,
  cancellationReason: String,
  expiresAt: Date, // For payment timeout
  // Refund tracking
  refund: {
    status: {
      type: String,
      enum: ['none', 'partial', 'full'],
      default: 'none'
    },
    totalRefunded: {
      type: Number,
      default: 0
    },
    serviceFeeRefunded: {
      type: Number,
      default: 0
    },
    stripeRefundId: String, // For full refunds
    stripeRefundIds: [String], // For multiple partial refunds
    reason: String,
    refundedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    refundedAt: Date,
    lastRefundAt: Date,
    refundedTickets: [{
      ticketId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Ticket'
      },
      ticketTypeId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'TicketType'
      },
      amount: Number,
      refundedAt: Date
    }],
    fundingSource: {
      type: String,
      enum: ['stripe-balance', 'bank-debit', 'platform-floated', 'pending'],
      default: 'pending'
    },
    organizerAcknowledged: {
      type: Boolean,
      default: false
    },
    acknowledgedAt: Date,
    stripeFeeAbsorbed: {
      type: Number,
      default: 0
    },
    netOrganizerCost: {
      type: Number,
      default: 0
    },
    costBreakdown: {
      customerReceives: Number,
      stripeFeeRetained: Number,
      platformFeeRetained: Number,
      totalDeductedFromOrganizer: Number
    },
    refundReasonCategory: {
      type: String,
      enum: ['event_cancelled', 'customer_request', 'duplicate_purchase', 'quality_issue', 'organizer_initiated', 'other'],
      default: 'other'
    }
  },
  // Phase 2D: Payout tracking (3-day hold after event end)
  payout: {
    status: {
      type: String,
      enum: ['held', 'scheduled', 'released', 'failed', 'n/a'],
      default: 'held'
    },
    scheduledAt: Date,
    releasedAt: Date,
    stripeTransferId: String,
    failureReason: String,
    skipReason: String
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes
orderSchema.index({ orderNumber: 1 });
orderSchema.index({ purchaser: 1 });
orderSchema.index({ event: 1 });
orderSchema.index({ status: 1 });
orderSchema.index({ 'payment.status': 1 });
orderSchema.index({ createdAt: -1 });
orderSchema.index({ 'qrCode.code': 1 });
orderSchema.index({ trackingId: 1 });
orderSchema.index({ promoterId: 1 });

// // Virtual for ticket count
// orderSchema.virtual('totalTickets').get(function() {
//   return (this.ticketItems || []).reduce((total, item) => total + (item.quantity * (item.groupSize || 1)), 0);
// });

// // Virtual for checking if order is complete
// orderSchema.virtual('isComplete').get(function() {
//   return this.status === 'confirmed' && this.payment.status === 'completed';
// });

// // Generate order number before saving
// orderSchema.pre('save', async function(next) {
//   if (!this.orderNumber) {
//     // Use UUID for guaranteed uniqueness (281 trillion combinations)
//     // Format: TIX-XXXXXXXXXXXX (12 uppercase hex characters from UUID)
//     const uuid = uuidv4().replace(/-/g, '').toUpperCase();
//     this.orderNumber = `TIX-${uuid.substring(0, 12)}`;
//   }

//   // Phase 2D: Auto-schedule payout for 3 days after event end (only on new orders)
//   if (this.isNew && this.payout && !this.payout.scheduledAt && this.event) {
//     try {
//       const EventModel = mongoose.model('Event');
//       const eventDoc = await EventModel.findById(this.event).select('basicInfo.date basicInfo.endDate');
//       if (eventDoc?.basicInfo) {
//         const eventEnd = eventDoc.basicInfo.endDate || eventDoc.basicInfo.date;
//         if (eventEnd) {
//           const scheduledAt = new Date(eventEnd);
//           scheduledAt.setDate(scheduledAt.getDate() + EVENT_PAYOUT_HOLD_DAYS);
//           this.payout.scheduledAt = scheduledAt;
//           this.payout.status = 'held';
//         }
//       }
//     } catch (err) {
//       console.error('Error scheduling payout:', err.message);
//     }
//   }
  
//   // Generate QR code
//   if (!this.qrCode.code) {
//     this.qrCode.code = uuidv4();
//     try {
//       const qrData = {
//         orderId: this._id,
//         orderNumber: this.orderNumber,
//         eventId: this.event,
//         code: this.qrCode.code
//       };
//       this.qrCode.image = await QRCode.toDataURL(JSON.stringify(qrData));
//     } catch (error) {
//       console.error('Error generating QR code:', error);
//     }
//   }
  
//   // Calculate subtotal from ticket items if not already set
//   const calculatedSubtotal = this.ticketItems.reduce((total, item) => total + item.subtotal, 0);
//   if (!this.pricing.subtotal || this.pricing.subtotal === 0) {
//     this.pricing.subtotal = calculatedSubtotal;
//   }

//   // Only calculate service fee if NOT already set by controller
//   // Controller uses: ((price × 6%) + $1) × qty (per-ticket calculation)
//   // This fallback uses: subtotal × 2.5% + $0.50 (only for legacy/direct saves)
//   if (this.payment.method !== 'free') {
//     if (!this.pricing.serviceFee || this.pricing.serviceFee === 0) {
//       this.pricing.serviceFee = Math.round((this.pricing.subtotal * 0.025 + 0.50) * 100) / 100;
//     }
//     if (!this.pricing.processingFee) {
//       this.pricing.processingFee = Math.round((this.pricing.subtotal * 0.029 + 0.30) * 100) / 100;
//     }
//   }

//   // Apply discount if promo code exists and discount not already set
//   if (this.promoCode && this.promoCode.discount && (!this.pricing.discount || this.pricing.discount === 0)) {
//     if (this.promoCode.type === 'percentage') {
//       this.pricing.discount = Math.round(this.pricing.subtotal * (this.promoCode.discount / 100) * 100) / 100;
//     } else {
//       this.pricing.discount = this.promoCode.discount;
//     }
//   }

//   // Only calculate total if NOT already set by controller
//   if (!this.pricing.total || this.pricing.total === 0) {
//     this.pricing.total = Math.max(0,
//       this.pricing.subtotal +
//       this.pricing.serviceFee +
//       this.pricing.processingFee +
//       this.pricing.tax -
//       this.pricing.discount
//     );
//   }
  
//   // Set expiration for pending orders (30 minutes)
//   if (this.status === 'pending' && !this.expiresAt) {
//     this.expiresAt = new Date(Date.now() + 30 * 60 * 1000);
//   }
  
//   // Update timestamps
//   if (this.status === 'confirmed' && !this.confirmedAt) {
//     this.confirmedAt = new Date();
//   }
  
//   if (this.status === 'cancelled' && !this.cancelledAt) {
//     this.cancelledAt = new Date();
//   }
  
//   if (this.payment.status === 'completed' && !this.payment.paidAt) {
//     this.payment.paidAt = new Date();
//   }
  
//   next();
// });

// // Method to confirm order
// orderSchema.methods.confirmOrder = async function() {
//   this.status = 'confirmed';
//   this.confirmedAt = new Date();
//   await this.save();
//   return this;
// };

// // Method to cancel order
// orderSchema.methods.cancelOrder = async function(reason) {
//   this.status = 'cancelled';
//   this.cancelledAt = new Date();
//   this.cancellationReason = reason;
//   await this.save();
//   return this;
// };

// // Method to process refund
// orderSchema.methods.processRefund = async function(amount, partial = false) {
//   if (partial) {
//     this.payment.status = 'partially_refunded';
//     this.payment.refundAmount = (this.payment.refundAmount || 0) + amount;
//   } else {
//     this.payment.status = 'refunded';
//     this.status = 'refunded';
//     this.payment.refundAmount = this.pricing.total;
//   }
//   this.payment.refundedAt = new Date();
//   await this.save();
//   return this;
// };

// // Method to get all tickets for this order
// orderSchema.methods.getTickets = async function() {
//   await this.populate('tickets');
//   return this.tickets;
// };

// // Method to generate tickets PDF
// orderSchema.methods.generateTicketsPDF = async function() {
//   // This would integrate with a PDF generation library
//   // For now, return ticket data
//   await this.populate('tickets event');
//   return {
//     orderNumber: this.orderNumber,
//     event: this.event,
//     tickets: this.tickets,
//     qrCode: this.qrCode.image
//   };
// };

// // Method to send confirmation email
// orderSchema.methods.sendConfirmationEmail = async function() {
//   // This will be implemented in the email service
//   return true;
// };

// // Static method to find expired orders
// orderSchema.statics.findExpiredOrders = function() {
//   return this.find({
//     status: 'pending',
//     expiresAt: { $lt: new Date() }
//   });
// };

// // Static method to get order statistics
// orderSchema.statics.getOrderStats = async function(eventId) {
//   const stats = await this.aggregate([
//     { $match: { event: mongoose.Types.ObjectId(eventId), status: 'confirmed' } },
//     {
//       $group: {
//         _id: null,
//         totalOrders: { $sum: 1 },
//         totalRevenue: { $sum: '$pricing.total' },
//         totalTickets: { $sum: { $sum: '$ticketItems.quantity' } },
//         averageOrderValue: { $avg: '$pricing.total' }
//       }
//     }
//   ]);

//   return stats[0] || {
//     totalOrders: 0,
//     totalRevenue: 0,
//     totalTickets: 0,
//     averageOrderValue: 0
//   };
// };

const Order = mongoose.model('Order', orderSchema);

export default Order;