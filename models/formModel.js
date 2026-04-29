import mongoose from "mongoose";
import { nanoid } from "nanoid";

// ---------------------------------------------------------------------------
// Sub-schemas
// ---------------------------------------------------------------------------

/**
 * Validation rules attached to a field.
 * Kept generic so it works across all field types.
 */
const ValidationSchema = new mongoose.Schema(
  {
    required: { type: Boolean, default: false },
    minLength: { type: Number, default: null },
    maxLength: { type: Number, default: null },
    min:       { type: Number, default: null },  // for number/date fields
    max:       { type: Number, default: null },
    pattern:   { type: String, default: null },  // regex string
    message:   { type: String, default: null },  // custom error message
  },
  { _id: false }
);

/**
 * A single option inside a dropdown / radio / checkbox field.
 */
const OptionSchema = new mongoose.Schema(
  {
    label: { type: String, required: true },
    value: { type: String, required: true },
  },
  { _id: false }
);

/**
 * A single field inside the form.
 *
 * `type` is intentionally an open String (not an enum) so you can
 * add new field types (date, file, rating, signature, …) without a
 * migration. The front-end FIELD_TYPES constant controls what the UI
 * exposes at any given time.
 */
const FieldSchema = new mongoose.Schema(
  {
    /** Stable client-side ID (e.g. nanoid). Used for drag-and-drop ordering. */
    fieldId: {
      type: String,
      required: true,
    },

    /** Field type — open string: "input" | "dropdown" | "label" | "textarea" |
     *  "checkbox" | "radio" | "date" | "file" | "rating" | "phone" | … */
    type: {
      type: String,
      required: true,
      trim: true,
    },

    /** Display label shown above the field */
    label: {
      type: String,
      default: "",
      trim: true,
    },

    /** Input placeholder text (relevant for input / textarea) */
    placeholder: {
      type: String,
      default: "",
      trim: true,
    },

    /** Instructional text rendered below the field */
    helpText: {
      type: String,
      default: "",
    },

    /** The key used when a submission is stored (snake_case recommended) */
    name: {
      type: String,
      required: true,
      trim: true,
    },

    /** Default value pre-filled in the field */
    defaultValue: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    /** Choices for dropdown / radio / checkbox / combobox */
    options: {
      type: [OptionSchema],
      default: [],
    },

    /** Whether the field is visible to the end-user */
    hidden: {
      type: Boolean,
      default: false,
    },

    /** Whether the field is read-only */
    readOnly: {
      type: Boolean,
      default: false,
    },

    /** Validation rules */
    validation: {
      type: ValidationSchema,
      default: () => ({}),
    },

    /**
     * Arbitrary extra config per field type.
     * Examples:
     *   input  → { inputType: "email" | "tel" | "number" | "password" | "url" }
     *   file   → { accept: ".pdf,.png", maxSizeMB: 5 }
     *   rating → { maxStars: 5 }
     *   date   → { includeTime: true }
     */
    config: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    /** Render order (0-indexed, ascending) */
    order: {
      type: Number,
      required: true,
    },

    /** Optional column-span for grid-based layouts (e.g. 1–12) */
    colSpan: {
      type: Number,
      default: 12,
    },
  },
  { _id: false }
);

/**
 * Top-level layout/style settings for the form as a whole.
 */
const FormSettingsSchema = new mongoose.Schema(
  {
    /** Show / hide the form title on the public page */
    showTitle:       { type: Boolean, default: true },
    showDescription: { type: Boolean, default: true },

    /** Redirect URL after a successful submission */
    redirectUrl: { type: String, default: null },

    /** Custom submit button label */
    submitLabel: { type: String, default: "Submit" },

    /** Message shown after a successful submission (if no redirectUrl) */
    successMessage: {
      type: String,
      default: "Thank you! Your response has been recorded.",
    },

    /** Brand / accent color (hex) */
    primaryColor: { type: String, default: "#10b981" },

    /** Allow / block multiple submissions from the same user */
    allowMultipleSubmissions: { type: Boolean, default: true },

    /** Close the form after a specific date */
    closeAfter: { type: Date, default: null },

    /** Cap total accepted submissions (null = unlimited) */
    maxSubmissions: { type: Number, default: null },
  },
  { _id: false }
);

// ---------------------------------------------------------------------------
// Main Form schema
// ---------------------------------------------------------------------------

const FormSchema = new mongoose.Schema(
  {
    /** Human-readable form title */
    title: {
      type: String,
      required: [true, "Form title is required"],
      trim: true,
      maxlength: [150, "Title cannot exceed 150 characters"],
    },

    /** Short description shown on the public form page */
    description: {
      type: String,
      default: "",
      trim: true,
      maxlength: [1000, "Description cannot exceed 1000 characters"],
    },

    /** Ordered array of field definitions */
    fields: {
      type: [FieldSchema],
      default: [],
    },

    /** Form-wide appearance / behaviour settings */
    settings: {
      type: FormSettingsSchema,
      default: () => ({}),
    },

    /**
     * Public shareable slug.
     * e.g. https://yourapp.com/f/<slug>
     * Defaults to a nanoid; can be overridden to a custom vanity slug.
     */
    slug: {
      type: String,
      unique: true,
      index: true,
      default: () => nanoid(10),
      trim: true,
      lowercase: true,
    },

    /** Whether the form is publicly accessible via its slug */
    isPublished: {
      type: Boolean,
      default: false,
      index: true,
    },

    /** Soft-delete flag */
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },

    /** Reference to the User who created the form */
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    /** Reference to the Organization this form belongs to */
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
      index: true,
    },

    /**
     * Tags / labels for internal organisation (not shown to end-users).
     * e.g. ["lead-capture", "onboarding", "survey"]
     */
    tags: {
      type: [String],
      default: [],
    },

    // ── Google Forms sync ───────────────────────────────────────────────────

    /**
     * The Google Forms formId returned by the Forms API after creation.
     * null until the form has been successfully synced to Google.
     */
    googleFormId: {
      type: String,
      default: null,
    },

    /**
     * The public responder URL (the link you share with respondents).
     * Populated alongside googleFormId on successful sync.
     */
    googleFormUrl: {
      type: String,
      default: null,
    },

    /**
     * If Google Forms creation failed, the error message is stored here
     * so the UI can surface it (e.g. "Connect your Google account first").
     * Cleared to null on a successful sync.
     */
    googleSyncError: {
      type: String,
      default: null,
    },
    googleFieldMap: {
      type: Map,
      of: String,
      default: {},
    },
  },
  {
    timestamps: true, // adds createdAt + updatedAt automatically
    toJSON: {
      virtuals: true,
      transform(_, ret) {
        ret.id = ret._id;
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

// ---------------------------------------------------------------------------
// Virtuals
// ---------------------------------------------------------------------------

/** Full public URL for the form */
FormSchema.virtual("formLink").get(function () {
  const base = process.env.PUBLIC_APP_URL ?? "https://yourapp.com";
  return `${base}/f/${this.slug}`;
});

// ---------------------------------------------------------------------------
// Indexes
// ---------------------------------------------------------------------------

// Most common query: all non-deleted forms for an org, newest first
FormSchema.index({ organizationId: 1, isDeleted: 1, createdAt: -1 });

// Slug lookups must be fast (public form renderer)
FormSchema.index({ slug: 1, isPublished: 1 });

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

/** Exclude soft-deleted forms from every query unless explicitly requested */
FormSchema.pre(/^find/, function (next) {
  if (this.getFilter().isDeleted === undefined) {
    this.where({ isDeleted: false });
  }
  next();
});

// ---------------------------------------------------------------------------
// Statics
// ---------------------------------------------------------------------------

FormSchema.statics.findByOrg = function (organizationId, projection = {}) {
  return this.find({ organizationId }).select(projection).sort({ createdAt: -1 });
};

FormSchema.statics.findBySlug = function (slug) {
  return this.findOne({ slug, isPublished: true });
};

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const Form = mongoose.model("Form", FormSchema);
export default Form;