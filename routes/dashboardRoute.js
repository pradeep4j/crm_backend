import { Router } from 'express';
import { param, validationResult } from 'express-validator';
// import { authenticate } from '../middleware/auth.middleware.js';
// import { authorizeOrganizer } from '../middleware/organizer.middleware.js';
import {
  getAudienceOverview,
  getRevenueOverview,
  getTicketStats,
  getFanActivity,
  getSegmentation,
  getMarketingReach,
} from '../controllers/dashboardController.js';
import { protect } from '../middleware/auth.middleware.js';

const router = Router();

// ── Auth on every dashboard route ─────────────────────────────────────────────
// router.use(authenticate);

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

/** Runs all rules then short-circuits with 400 if any fail. */
const validate = (rules) => [
  ...rules,
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
    next();
  },
];

const organizerRule = () =>
  param('organizerId').isMongoId().withMessage('organizerId must be a valid ObjectId');

// Shared middleware chain for every dashboard route:
//   validate organizerId → confirm organizer ownership → run controller
// const dashboardGuard = [validate([organizerRule()]), authorizeOrganizer];

// ---------------------------------------------------------------------------
// Routes  (all read-only — no mutations, no Redis writes)
// ---------------------------------------------------------------------------

/** GET /api/dashboard/:organizerId/overview */
router.get('/:organizationId/overview', protect, getAudienceOverview);

/** GET /api/dashboard/:organizerId/revenue */
router.get('/:organizerId/revenue', protect, getRevenueOverview);

/** GET /api/dashboard/:organizerId/tickets */
router.get('/:organizerId/tickets', protect, getTicketStats);

/** GET /api/dashboard/:organizerId/activity */
router.get('/:organizerId/activity', protect, getFanActivity);

/** GET /api/dashboard/:organizerId/segmentation */
router.get('/:organizerId/segmentation', protect, getSegmentation);

/** GET /api/dashboard/:organizerId/marketing */
router.get('/:organizerId/marketing', protect, getMarketingReach);

export default router;