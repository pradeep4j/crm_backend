// routes/eventbrite.routes.js

import express from 'express';
import {
  startEventbriteOAuth,
  eventbriteCallback,
  getEventbriteStatus,
  disconnectEventbrite,
  getEvents,
  getAttendees,
  getOrganizationsController,
  fetchEventbriteOrganizers,
  saveEventbriteMapping,
  triggerEventbriteSync,
  subscribeToEventbriteWebhook,
  getEventbriteIntegrationStatus,
  toggleUserWebhookController,
  toggleOrgWebhookSyncController,
//   getEventbriteEvents,
//   getEventbriteAttendees,
} from '../../controllers/eventbriteIntegration.controller.js';

import {
  protect,
  requireEmailVerification,
  requireCompleteProfile
} from '../../middleware/auth.middleware.js';

const router = express.Router();

/* =========================================================
   EVENTBRITE OAUTH ROUTES
========================================================= */

// Step 1: Generate OAuth redirect URL
router.get(
  '/auth-url',
  protect,
  // requireEmailVerification,
  // requireCompleteProfile,
  startEventbriteOAuth
);

// Step 2: OAuth callback (NO protect — external redirect)
router.get(
  '/callback',
  protect,
  eventbriteCallback
);


/* =========================================================
   CONNECTION STATUS
========================================================= */

router.get(
  '/status',
  protect,
  requireEmailVerification,
  getEventbriteStatus
);


/* =========================================================
   DISCONNECT
========================================================= */

router.post(
  '/disconnect',
  protect,
  requireEmailVerification,
  disconnectEventbrite
);


/* =========================================================
   DATA ROUTES
========================================================= */

// Organizations
router.get('/organizations', protect, getOrganizationsController);

// Events (with pagination)
router.get('/organizations/:orgId/events', protect, getEvents);

// Attendees (with pagination)
router.get('/events/:eventId/attendees', protect, getAttendees);

router.get(
  "/:organizationId/get",
  protect,
  // Optional: Add a middleware here to check if req.user has "admin" rights in this specific organization
  fetchEventbriteOrganizers
);

router.post(
  "/:organizationId/link",
  protect,
  saveEventbriteMapping
);

router.post("/:organizationId/sync", triggerEventbriteSync);

router.get(
  "/:organizationId/status",
  protect,
  getEventbriteIntegrationStatus
)

// USER LEVEL: Subscribes/Unsubscribes via Eventbrite API
// Route: POST /integrations/eventbrite/user/webhook
router.post("/user/webhook", protect, toggleUserWebhookController);

// ORGANIZATION LEVEL: Toggles internal Tixmojo sync flag
// Route: PATCH /integrations/eventbrite/:organizationId/webhook-sync
router.patch("/:organizationId/webhook-sync", protect, toggleOrgWebhookSyncController);

export default router;