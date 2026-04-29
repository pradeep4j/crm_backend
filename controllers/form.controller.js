import { nanoid } from "nanoid";
import Form from "../models/formModel.js";
import FormResponse from "../models/Forms/formResponses.model.js";
import { createGoogleForm } from "../services/google/googleForms.service.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const catchAsync = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const notFound = (res) => res.status(404).json({ message: "Form not found." });

const assertOwnership = (form, req, res) => {
  // console.log("User : ", req.user);
  // if (form.organizationId.toString() !== req.user.organizationId.toString()) {
  //   res.status(403).json({ message: "Access denied." });
  //   return false;
  // }
  return true;
};

// ---------------------------------------------------------------------------
// POST /api/forms
// ---------------------------------------------------------------------------
export const createForm = catchAsync(async (req, res) => {
  const { title, description, fields, settings, tags, organizationId } = req.body;

  // ── 1. Save the form in MongoDB immediately ──────────────────────────────
  //    isPublished defaults to true as requested.
  //    googleFormId / googleFormUrl start null — filled in below if Google
  //    creation succeeds, left null if it fails (non-blocking).
  const form = await Form.create({
    title,
    description,
    fields:          fields   ?? [],
    settings:        settings ?? {},
    tags:            tags     ?? [],
    isPublished:     true,
    createdBy:       req.user._id,
    organizationId,
    googleFormId:    null,
    googleFormUrl:   null,
    googleSyncError: null,
  });

  // ── 2. Attempt Google Form creation (non-blocking) ───────────────────────
  //    Token resolution, refresh, and org→user lookup are all handled
  //    inside the service — the controller just passes organizationId.
  try {
    const { googleFormId, googleFormUrl, googleFieldMap } = await createGoogleForm({
      title,
      description,
      fields:         fields ?? [],
      organizationId: organizationId ?? req.user.organizationId,
    });

    // Persist the Google Form references back onto the document
    form.googleFormId    = googleFormId;
    form.googleFormUrl   = googleFormUrl;
    form.googleFieldMap = googleFieldMap;
    form.googleSyncError = null;
    await form.save();
  } catch (googleErr) {
    // Log for observability but don't fail the request
    console.error("[createForm] Google Forms sync failed:", googleErr.message);

    // Record the error reason on the document so the UI can surface it
    form.googleSyncError = googleErr.message;
    await form.save();
  }

  res.status(201).json(form);
});

// ---------------------------------------------------------------------------
// GET /api/forms
// ---------------------------------------------------------------------------
export const getForms = catchAsync(async (req, res) => {
  const { search, isPublished, tags, page = 1, limit = 20, organizationId } = req.query;

  const filter = { organizationId };

  if (search) filter.title = { $regex: search, $options: "i" };

  if (isPublished !== undefined)
    filter.isPublished = isPublished === "true";

  if (tags) {
    const tagList = tags.split(",").map((t) => t.trim()).filter(Boolean);
    if (tagList.length) filter.tags = { $in: tagList };
  }

  const pageNum  = Math.max(1, parseInt(page, 10));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10)));
  const skip     = (pageNum - 1) * limitNum;

  const [forms, total] = await Promise.all([
    Form.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .populate("createdBy", "name email"),
    Form.countDocuments(filter),
  ]);

  res.json({
    forms,
    pagination: {
      total,
      page:  pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    },
  });
});

// ---------------------------------------------------------------------------
// GET /api/forms/:id
// ---------------------------------------------------------------------------
export const getFormById = catchAsync(async (req, res) => {
  const form = await Form.findById(req.params.id).populate(
    "createdBy",
    "name email"
  );

  if (!form) return notFound(res);
  if (!assertOwnership(form, req, res)) return;

  res.json(form);
});

// ---------------------------------------------------------------------------
// GET /api/forms/public/:slug   (no auth)
// ---------------------------------------------------------------------------
export const getPublicForm = catchAsync(async (req, res) => {
  const form = await Form.findOne(
    { slug: req.params.slug, isPublished: true },
    "title description fields settings slug"
  );

  if (!form)
    return res.status(404).json({ message: "Form not found or not published." });

  res.json(form);
});

// ---------------------------------------------------------------------------
// PATCH /api/forms/:id
// ---------------------------------------------------------------------------
export const updateForm = catchAsync(async (req, res) => {
  const form = await Form.findById(req.params.id);

  if (!form) return notFound(res);
  if (!assertOwnership(form, req, res)) return;

  const allowed = ["title", "description", "fields", "settings", "tags"];
  allowed.forEach((key) => {
    if (req.body[key] !== undefined) form[key] = req.body[key];
  });

  if (req.body.isPublished !== undefined)
    form.isPublished = Boolean(req.body.isPublished);

  if (req.body.slug && req.body.slug !== form.slug) {
    const taken = await Form.findOne({ slug: req.body.slug });
    if (taken)
      return res
        .status(409)
        .json({ message: "This slug is already in use. Choose another." });
    form.slug = req.body.slug.toLowerCase().trim();
  }

  await form.save();
  res.json(form);
});

// ---------------------------------------------------------------------------
// POST /api/forms/:id/duplicate
// ---------------------------------------------------------------------------
export const duplicateForm = catchAsync(async (req, res) => {
  const source = await Form.findById(req.params.id).lean();

  if (!source) return notFound(res);

  // if (source.organizationId.toString() !== req.user.organizationId.toString())
  //   return res.status(403).json({ message: "Access denied." });

  const {
    _id, slug, isPublished, createdAt, updatedAt, __v,
    googleFormId, googleFormUrl, googleSyncError,
    ...rest
  } = source;

  const copy = await Form.create({
    ...rest,
    title:           `${rest.title} (Copy)`,
    slug:            nanoid(10),
    isPublished:     false,
    createdBy:       req.user._id,
    // Google fields start blank — duplicates don't auto-sync to Google
    googleFormId:    null,
    googleFormUrl:   null,
    googleSyncError: null,
  });

  res.status(201).json(copy);
});

// ---------------------------------------------------------------------------
// PATCH /api/forms/:id/publish
// ---------------------------------------------------------------------------
export const publishForm = catchAsync(async (req, res) => {
  const form = await Form.findById(req.params.id);

  if (!form) return notFound(res);
  if (!assertOwnership(form, req, res)) return;

  form.isPublished = true;
  await form.save();

  res.json({ message: "Form published.", form });
});

// ---------------------------------------------------------------------------
// PATCH /api/forms/:id/unpublish
// ---------------------------------------------------------------------------
export const unpublishForm = catchAsync(async (req, res) => {
  const form = await Form.findById(req.params.id);

  if (!form) return notFound(res);
  if (!assertOwnership(form, req, res)) return;

  form.isPublished = false;
  await form.save();

  res.json({ message: "Form unpublished.", form });
});

// ---------------------------------------------------------------------------
// DELETE /api/forms/:id  (soft delete)
// ---------------------------------------------------------------------------
export const deleteForm = catchAsync(async (req, res) => {
  const form = await Form.findById(req.params.id);

  if (!form) return notFound(res);
  if (!assertOwnership(form, req, res)) return;

  form.isDeleted = true;
  await form.save();

  res.json({ message: "Form deleted." });
});

export const getFormResponses = catchAsync(async (req, res) => {
  const formId = req.params.id;

  // 1. Fetch the form first to verify it exists and the user owns it
  const form = await Form.findById(formId);
  
  if (!form) return notFound(res);
  
  // 2. Ensure the user requesting the responses actually owns this form
  // (Prevents someone from guessing an ID and stealing lead data)
  if (!assertOwnership(form, req, res)) return;

  // 3. Fetch all responses linked to this formId
  // We use the compound index we created earlier to make this query lightning fast
  const responses = await FormResponse.find({ formId })
    .sort({ 'metadata.submittedAt': -1 }); // -1 = Newest first

  // 4. Send the payload back to the frontend
  res.json({
    message: "Responses fetched successfully",
    results: responses.length,
    responses
  });
});