import express from "express";
import {
  getForms,
  getFormById,
  getPublicForm,
  createForm,
  updateForm,
  duplicateForm,
  publishForm,
  unpublishForm,
  deleteForm,
  getFormResponses,
} from "../controllers/form.controller.js";
import { protect } from "../middleware/auth.middleware.js"; // your existing auth guard

const router = express.Router();

// ---------------------------------------------------------------------------
// Public (no auth) — form renderer hits this with a slug
// ---------------------------------------------------------------------------

/**
 * GET /api/forms/public/:slug
 * Returns a published form by its slug (fields + settings only — no org/user info).
 */
router.get("/public/:slug", getPublicForm);

// ---------------------------------------------------------------------------
// Protected — all routes below require a valid session / JWT
// ---------------------------------------------------------------------------

router.use(protect);

/**
 * GET  /api/forms          — list all forms for the caller's org
 * POST /api/forms          — create a new form
 */
router.route("/").get(getForms).post(createForm);

/**
 * GET    /api/forms/:id    — fetch one form (full document)
 * PATCH  /api/forms/:id    — partial update (title, description, fields, settings, tags)
 * DELETE /api/forms/:id    — soft-delete
 */
router.route("/:id").get(getFormById).patch(updateForm).delete(deleteForm);

/**
 * POST /api/forms/:id/duplicate
 * Clones a form (new slug, isPublished: false).
 */
router.post("/:id/duplicate", duplicateForm);

/**
 * PATCH /api/forms/:id/publish
 * Toggles isPublished → true.
 */
router.patch("/:id/publish", publishForm);

/**
 * PATCH /api/forms/:id/unpublish
 * Toggles isPublished → false.
 */
router.patch("/:id/unpublish", unpublishForm);

router.get('/:id/responses', getFormResponses);

export default router;