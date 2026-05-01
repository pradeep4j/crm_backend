import mongoose from 'mongoose';
const { Schema, model, Types } = mongoose;

const CampaignLinkSchema = new Schema({
  // Campaign context
  campaign_id:          { type: Types.ObjectId, ref: 'Campaign', required: false },
  campaign_version:     { type: String },
  message_template_id:  { type: String },

  // Fan
  fan_id:               { type: Types.ObjectId, ref: 'FanProfile', required: true },
  recipient:            {
    phone:    String,
    email:    String,
    whatsapp: String,
  },

  // Why this was triggered
  missing_fields:           [String],
  data_completeness_before: Schema.Types.Mixed, // snapshot

  // Link
  link_token:   { type: String, unique: true }, // short opaque token for URL
  jwt_token:    { type: String },
  expires_at:   { type: Date },

  // Delivery
  medium:           { type: String, enum: ['whatsapp', 'sms', 'email'] },
  medium_id:        { type: String },  // provider message ID
  delivery_status:  { type: String, enum: ['queued', 'sent', 'delivered', 'failed'] },
  sent_at:          { type: Date },
  retry_count:      { type: Number, default: 0 },
  failure_reason:   { type: String },

  // Interaction
  link_clicked_at:    { type: Date },
  click_count:        { type: Number, default: 0 },
  form_opened_at:     { type: Date },
  form_submitted_at:  { type: Date },
  submission_payload: { type: Schema.Types.Mixed },
  ip_address:         { type: String },
  user_agent:         { type: String },

  // Lifecycle status
  status: {
    type: String,
    enum: ['pending', 'delivered', 'opened', 'form_submitted', 'rewarded', 'expired', 'failed', 'deleted'],
    default: 'pending',
  },

  // Soft delete timestamp — set when status transitions to 'deleted'
  deleted_at: { type: Date, default: null },

  // Reward
  reward_status:   { type: String, enum: ['not_issued', 'issued', 'failed'], default: 'not_issued' },
  reward_issued_at: { type: Date },
  event_id:         { type: Types.ObjectId, ref: 'Event' },
  tickets:          [{ type: Types.ObjectId, ref: 'Ticket' }],
  rewarded_by:      { type: String },

  // Reminders
  reminders: [{ sent_at: Date, medium: String, medium_id: String }],

  // Ops
  notes: { type: String },
}, { timestamps: true });

CampaignLinkSchema.index({ fan_id: 1 });
CampaignLinkSchema.index({ campaign_id: 1, status: 1 });
CampaignLinkSchema.index({ link_token: 1 }, { unique: true });
CampaignLinkSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 }); // optional TTL


const MissingDataForm = mongoose.model("MissingDataForm", CampaignLinkSchema);
export default MissingDataForm;

const formTokenUsageSchema = new Schema(
  {
    // The actual JWT token (kept for referencing in error messages / support)
    token: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
 
    // Reference to the fan who submitted
    fan_id: {
      type: Schema.Types.ObjectId,
      ref: "FanProfile",
      required: true,
      index: true,
    },
 
    // Timestamp when the token was successfully used
    used_at: {
      type: Date,
      default: () => new Date(),
      index: true,
    },
 
    // The entire submission payload for audit purposes
    submission_payload: {
      type: Schema.Types.Mixed,
      default: null,
    },
  },
  {
    timestamps: true, // adds createdAt, updatedAt
  }
);
 
// Compound index for queries like "find used tokens for this fan"
formTokenUsageSchema.index({ fan_id: 1, used_at: -1 });
 
// Sparse index to quickly find tokens by their hash (optional, for high-volume scenarios)
// formTokenUsageSchema.index({ tokenHash: 1 }, { sparse: true });
 
export const FormTokenUsage = model("FormTokenUsage", formTokenUsageSchema);