import mongoose from 'mongoose';

const ticketTypeSchema = new mongoose.Schema({
  event: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Event',
    required: true
  },
  name: {
    type: String,
    required: true,
    trim: true,
    maxlength: 100
  },
  description: {
    type: String,
    maxlength: 500
  },
  pricing: {
    type: {
      type: String,
      enum: ['free', 'paid'],
      required: true
    },
    // For paid tickets only
    paidType: {
      type: String,
      enum: ['fixed', 'flexible']
    },
    // Fixed pricing
    fixedPrice: {
      amount: Number,
      currency: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Currency'
      }
    },
    // Flexible pricing (pay what you want)
    flexiblePrice: {
      minimumAmount: Number,     // Hard floor - users cannot pay less
      suggestedAmount: Number,   // Guidance for users (shown as placeholder/hint)
      currency: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Currency'
      },
      displayHint: {
        type: String,
        enum: ['Most people pay', 'Suggested amount', 'Covers event costs', 'Support the organizer'],
        default: 'Suggested amount'
      }
    }
  },
  capacity: {
    isUnlimited: {
      type: Boolean,
      default: true
    },
    total: Number,
    sold: {
      type: Number,
      default: 0
    },
    remaining: Number,
    waitlist: {
      enabled: {
        type: Boolean,
        default: false
      },
      capacity: Number,
      currentSize: {
        type: Number,
        default: 0
      }
    }
  },
  salesPeriod: {
    startDate: Date,
    endDate: Date,
    timezone: String
  },
  visibility: {
    hidden: {
      type: Boolean,
      default: false
    },
    markedAsSoldOut: {
      type: Boolean,
      default: false
    },
    requiresAccessCode: {
      type: Boolean,
      default: false
    },
    accessCode: String
  },
  restrictions: {
    minPerOrder: {
      type: Number,
      default: 1,
      min: 1
    },
    maxPerOrder: {
      type: Number,
      default: 10,
      max: 100
    },
    maxPerUser: Number,
    requiresApproval: {
      type: Boolean,
      default: false
    },
    ticketIncrementStep: {
      type: Number,
      default: 1,
      min: 1,
      max: 10,
      validate: {
        validator: Number.isInteger,
        message: 'Ticket increment step must be a whole number'
      }
    },
    maxPerUserLifetime: {
      type: Number,
      default: null,
      min: 1,
      validate: {
        validator: function(value) {
          if (value === null || value === undefined) return true;
          return Number.isInteger(value) && value > 0;
        },
        message: 'maxPerUserLifetime must be a positive integer or null'
      }
    }
  },
  customFields: [{
    fieldName: {
      type: String,
      required: true
    },
    fieldType: {
      type: String,
      enum: ['text', 'email', 'phone', 'select', 'checkbox', 'date', 'number'],
      required: true
    },
    required: {
      type: Boolean,
      default: false
    },
    placeholder: String,
    options: [String], // For select fields
    validation: String, // Regex pattern
    order: Number
  }],
  perks: [{
    type: String,
    trim: true
  }],
  position: {
    type: Number,
    default: 0
  },
  isActive: {
    type: Boolean,
    default: true
  },
  metrics: {
    views: {
      type: Number,
      default: 0
    },
    addedToCart: {
      type: Number,
      default: 0
    },
    purchased: {
      type: Number,
      default: 0
    },
    revenue: {
      type: Number,
      default: 0
    }
  },
  transferPolicy: {
    allowed: {
      type: Boolean,
      default: true
    },
    fee: Number,
    deadline: Date
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes
ticketTypeSchema.index({ event: 1, position: 1 });
ticketTypeSchema.index({ event: 1, name: 1 });
ticketTypeSchema.index({ 'visibility.hidden': 1 });
ticketTypeSchema.index({ 'salesPeriod.startDate': 1, 'salesPeriod.endDate': 1 });

// Virtual to check if ticket is currently on sale
ticketTypeSchema.virtual('isOnSale').get(function() {
  if (!this.isActive) return false;
  
  const now = new Date();
  
  if (this.salesPeriod.startDate && now < this.salesPeriod.startDate) {
    return false;
  }
  
  if (this.salesPeriod.endDate && now > this.salesPeriod.endDate) {
    return false;
  }
  
  if (!this.capacity.isUnlimited && this.capacity.remaining <= 0) {
    return false;
  }
  
  return true;
});

// Virtual to check if ticket is sold out
ticketTypeSchema.virtual('isSoldOut').get(function() {
  if (this.capacity.isUnlimited) return false;
  return this.capacity.remaining <= 0;
});

// Virtual to get display price
ticketTypeSchema.virtual('displayPrice').get(function() {
  if (this.pricing.type === 'free') {
    return 'Free';
  }
  
  if (this.pricing.paidType === 'fixed') {
    return this.pricing.fixedPrice.amount;
  }
  
  if (this.pricing.paidType === 'flexible') {
    return {
      min: this.pricing.flexiblePrice.minimumAmount,
      suggested: this.pricing.flexiblePrice.suggestedAmount,
      hint: this.pricing.flexiblePrice.displayHint
    };
  }
});

// Pre-save hook to calculate remaining capacity
ticketTypeSchema.pre('save', function(next) {
  // Calculate remaining capacity
  if (!this.capacity.isUnlimited && this.capacity.total) {
    this.capacity.remaining = Math.max(0, this.capacity.total - this.capacity.sold);
    
    // Enable waitlist if sold out and waitlist is configured
    if (this.capacity.remaining === 0 && this.capacity.waitlist.capacity) {
      this.capacity.waitlist.enabled = true;
    }
  }
  
  // Validate pricing configuration
  if (this.pricing.type === 'paid') {
    if (!this.pricing.paidType) {
      return next(new Error('Paid tickets must specify either fixed or flexible pricing'));
    }
    
    if (this.pricing.paidType === 'fixed' && !this.pricing.fixedPrice.amount) {
      return next(new Error('Fixed price tickets must have an amount'));
    }
    
    if (this.pricing.paidType === 'flexible') {
      if (!this.pricing.flexiblePrice.minimumAmount) {
        return next(new Error('Flexible price tickets must have a minimum amount'));
      }
      if (this.pricing.flexiblePrice.suggestedAmount < this.pricing.flexiblePrice.minimumAmount) {
        this.pricing.flexiblePrice.suggestedAmount = this.pricing.flexiblePrice.minimumAmount;
      }
    }
  }
  
  next();
});

// Method to check availability
ticketTypeSchema.methods.checkAvailability = function(quantity = 1) {
  if (!this.isActive) return false;
  if (!this.isOnSale) return false;
  
  if (this.capacity.isUnlimited) return true;
  
  return this.capacity.remaining >= quantity;
};

// Method to reserve tickets
ticketTypeSchema.methods.reserveTickets = async function(quantity, amount) {
  if (!this.checkAvailability(quantity)) {
    throw new Error('Tickets not available');
  }
  
  this.capacity.sold += quantity;
  if (!this.capacity.isUnlimited) {
    this.capacity.remaining = Math.max(0, this.capacity.total - this.capacity.sold);
  }
  
  // Update metrics
  this.metrics.purchased += quantity;
  this.metrics.revenue += amount;
  
  await this.save();
  return true;
};

// Method to release tickets (for cancelled orders)
ticketTypeSchema.methods.releaseTickets = async function(quantity, amount) {
  this.capacity.sold = Math.max(0, this.capacity.sold - quantity);
  
  if (!this.capacity.isUnlimited) {
    this.capacity.remaining = Math.min(this.capacity.total, this.capacity.remaining + quantity);
  }
  
  // Update metrics
  this.metrics.purchased = Math.max(0, this.metrics.purchased - quantity);
  this.metrics.revenue = Math.max(0, this.metrics.revenue - amount);
  
  // Check if we should notify waitlist
  if (this.capacity.waitlist.enabled && this.capacity.remaining > 0) {
    // Trigger waitlist notification (handled by service)
    this.waitlistNotificationNeeded = true;
  }
  
  await this.save();
  return true;
};

// Method to validate custom fields
ticketTypeSchema.methods.validateCustomFields = function(data) {
  const errors = [];
  
  for (const field of this.customFields) {
    const value = data[field.fieldName];
    
    // Check required fields
    if (field.required && !value) {
      errors.push(`${field.fieldName} is required`);
      continue;
    }
    
    // Skip validation if field is not required and empty
    if (!field.required && !value) continue;
    
    // Validate based on field type
    switch (field.fieldType) {
      case 'email':
        const emailRegex = /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/;
        if (!emailRegex.test(value)) {
          errors.push(`${field.fieldName} must be a valid email`);
        }
        break;
        
      case 'phone':
        const phoneRegex = /^[+]?[(]?[0-9]{1,4}[)]?[-\s.]?[(]?[0-9]{1,4}[)]?[-\s.]?[0-9]{1,5}[-\s.]?[0-9]{1,5}$/;
        if (!phoneRegex.test(value)) {
          errors.push(`${field.fieldName} must be a valid phone number`);
        }
        break;
        
      case 'select':
        if (!field.options.includes(value)) {
          errors.push(`${field.fieldName} must be one of: ${field.options.join(', ')}`);
        }
        break;
        
      case 'date':
        if (isNaN(Date.parse(value))) {
          errors.push(`${field.fieldName} must be a valid date`);
        }
        break;
        
      case 'number':
        if (isNaN(value)) {
          errors.push(`${field.fieldName} must be a number`);
        }
        break;
        
      default:
        // Custom validation regex
        if (field.validation) {
          const regex = new RegExp(field.validation);
          if (!regex.test(value)) {
            errors.push(`${field.fieldName} is invalid`);
          }
        }
    }
  }
  
  return errors.length > 0 ? errors : null;
};

const TicketType = mongoose.model('TicketType', ticketTypeSchema);

export default TicketType;