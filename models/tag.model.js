import mongoose from "mongoose";
/**
 * Tag
 *
 * tagType enum:
 *   'import'  — created automatically when an importTag is sent with a CSV
 *               import (zoho, mgl, eventbrite…). Represents a named batch /
 *               platform source (e.g. "south_club_mel", "wknd_newsletter").
 *               Shown in the persistent import-filter strip above the table,
 *               always visible regardless of whether the filter panel is open.
 *
 *   'manual'  — created by the organizer through the UI (e.g. "vip", "b2b").
 *               Shown inside the collapsible filter panel's tag multi-select.
 *
 * label defaults to value if not explicitly provided (see pre-validate hook).
 */

const tagSchema = new mongoose.Schema(
  {
    organizationId: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'User',
      required: true,
    },
    value: {
      type:      String,
      required:  true,
      trim:      true,
      lowercase: true,
    },
    label: {
      type:  String,
      trim:  true,
      // Defaults to value — set in pre-validate so it's always populated
    },
    tagType: {
      type:    String,
      enum:    ['primary', 'secondary'],
      default: 'secondary',
    },
  },
  { timestamps: true }
);

// ── Default label = value ─────────────────────────────────────────────────────
// Remove the pre('validate') hook and replace it with this:
tagSchema.pre('findOneAndUpdate', function (next) {
  const update = this.getUpdate();

  // Ensure $setOnInsert exists before trying to modify it
  if (update.$setOnInsert) {
    // If value is being set, but label is not, make them match
    if (update.$setOnInsert.value && !update.$setOnInsert.label) {
      update.$setOnInsert.label = update.$setOnInsert.value;
    }
  }
  next();
});

// ── Indexes ───────────────────────────────────────────────────────────────────

// Primary uniqueness constraint — no duplicate tag values per organizer
tagSchema.index({ organizationId: 1, value: 1 }, { unique: true });

// Fast per-type fetches (e.g. GET /tags?type=import)
tagSchema.index({ organizationId: 1, tagType: 1 });

export const Tag = mongoose.models.Tag
  || mongoose.model('Tag', tagSchema);