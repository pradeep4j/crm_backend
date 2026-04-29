// routes/google.routes.js
import express from 'express';
import {
  startGoogleOAuth,
  googleCallback,
  getGoogleStatus,
  disconnectGoogle,
  getYouTubeChannels,
  getYouTubeVideos,
  getYouTubeComments,
  getChannelAnalyticsController,
  getVideoAnalyticsController,
} from '../../controllers/googleIntegration.controller.js';

import {
  protect,
  requireEmailVerification,
  requireCompleteProfile,
} from '../../middleware/auth.middleware.js';

const router = express.Router();

/* =========================================================
   GOOGLE OAUTH ROUTES
========================================================= */

// Step 1: Generate OAuth redirect URL and redirect user to Google consent screen
router.get(
  '/auth-url',
  protect,
  requireEmailVerification,
  requireCompleteProfile,
  startGoogleOAuth
);

// Step 2: OAuth callback — Google redirects here after consent
// NOTE: protect is included because session carries userId; adjust if needed
router.get(
  '/callback',
  googleCallback
);

/* =========================================================
   CONNECTION STATUS
========================================================= */

router.get(
  '/status',
  protect,
  requireEmailVerification,
  getGoogleStatus
);

/* =========================================================
   DISCONNECT
========================================================= */

router.post(
  '/disconnect',
  protect,
  requireEmailVerification,
  disconnectGoogle
);

/* =========================================================
   YOUTUBE — CHANNEL & VIDEO DATA
========================================================= */

// Get authenticated user's YouTube channels
router.get(
  '/youtube/channels',
  protect,
  getYouTubeChannels
);

// Get videos for a specific channel (with pagination)
// Query params: ?pageToken=<token>&maxResults=25
router.get(
  '/youtube/channels/:channelId/videos',
  protect,
  getYouTubeVideos
);

// Get comments for a specific video (with pagination)
// Query params: ?pageToken=<token>&maxResults=50
router.get(
  '/youtube/videos/:videoId/comments',
  protect,
  getYouTubeComments
);

/* =========================================================
   YOUTUBE ANALYTICS
========================================================= */

// Channel-level analytics (views, watchTime, likes, comments, subs)
// Query params: ?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&dimensions=day
router.get(
  '/youtube/analytics/channel',
  protect,
  getChannelAnalyticsController
);

// Per-video analytics ranked by views
// Query params: ?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&maxResults=10
router.get(
  '/youtube/analytics/videos',
  protect,
  getVideoAnalyticsController
);

export default router;