import { Router }      from 'express';
import { param }       from 'express-validator';
import { validationResult } from 'express-validator';
import { getOverview } from '../controllers/fanOverviewController.js';

const router = Router({ mergeParams: true });

const validate = rules => [
  ...rules,
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
    next();
  },
];

/**
 * GET /organizers/:organizerId/fans/overview
 *
 * IMPORTANT: This route must be mounted BEFORE the /:fanProfileId
 * wildcard in fanRoutes.js, otherwise Express will treat the literal
 * string "overview" as a fanProfileId and return a 400 validation error.
 *
 * Mount order in app.js:
 *   app.use('/organizers/:organizerId/fans', fanOverviewRoutes);  // first
 *   app.use('/organizers/:organizerId/fans', fanRoutes);          // second
 */
router.get(
  '/overview',
  validate([
    param('organizerId').isMongoId().withMessage('organizerId must be a valid ObjectId'),
  ]),
  getOverview
);

export default router;