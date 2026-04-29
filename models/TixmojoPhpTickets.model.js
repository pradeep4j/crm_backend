import mongoose from "mongoose";

const TixmojoPhpTicketsSchema = new mongoose.Schema({
  contact_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "FanProfile",
    required: true
  },
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Organization",
    required: true
  },

  // snapshot identity
  email: String,
  phone: String,

  booking_code: String,

  event: {
    id: Number,
    name: String
  },

  tickets: [
    {
      ticket_id: Number,

      label: String, // fan_zone_name

      status: {
        type: Number,
        enum: [0, 1], // 1 = active, 0 = refunded
        default: 1
      },
      scan_status: Boolean,

      total: Number // Number of types
    }
  ],

  amount: {
    total: Number
  },

  source: {
    type: String,
    default: "legacy_mysql"
  },

  date: Date,

  createdAt: {
    type: Date,
    default: Date.now
  },

  updatedAt: {
    type: Date,
    default: Date.now
  }
});

export const TixmojoPhpTickets = mongoose.models.TixmojoPhpTickets
  || mongoose.model('TixmojoPhpTickets', TixmojoPhpTicketsSchema);