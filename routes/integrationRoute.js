// routes/integrations.routes.js

import express from 'express';
import eventbriteRoutes from './integrations/eventbrite.routes.js';
import googleRoutes from './integrations/google.routes.js';
import facebookRoutes from './integrations/facebook.routes.js';
import instagramRoutes from './integrations/instagram.routes.js';
import twilioRoutes from '../modules/communications/twilio.routes.js'
import justcallRoutes from '../modules/communications/communications.routes.js';
import {
  getInstagramStatus,
  getInstagramAuthUrl,
  disconnectInstagram,
  getInstagramAccounts,
  getInstagramAnalytics,
  getInstagramLeads,
} from '../controllers/integration.controller.js';

import {
  protect,
  requireEmailVerification,
} from '../middleware/auth.middleware.js';

const router = express.Router();

/* =========================================================
   INSTAGRAM ROUTES
========================================================= */

router.get(
  '/instagram/status',
  protect,
  requireEmailVerification,
  getInstagramStatus
);

router.get(
  '/instagram/auth-url',
  protect,
  requireEmailVerification,
  getInstagramAuthUrl
);

router.post(
  '/instagram/disconnect',
  protect,
  requireEmailVerification,
  disconnectInstagram
);

router.get('/instagram/accounts', protect, getInstagramAccounts);
router.get('/instagram/accounts/:accountId/analytics', protect, getInstagramAnalytics);
router.get('/instagram/accounts/:accountId/leads', protect, getInstagramLeads);

/* =========================================================
  INTEGRATION ROUTES (Modular Mount)
========================================================= */

router.use('/eventbrite', eventbriteRoutes);
router.use('/google', googleRoutes);
router.use('/facebook', facebookRoutes);
router.use('/instagram', instagramRoutes);
router.use('/justcall', protect, justcallRoutes);
router.use('/twilio', protect, twilioRoutes);

export default router;