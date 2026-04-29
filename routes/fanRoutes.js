import { Router } from 'express';
import { param, query, body, validationResult } from 'express-validator';
import * as fanController from '../controllers/fanController.js';
import { getFanDetails } from '../controllers/fanController.js';
import { upload } from '../middleware/upload.middleware.js';

const router = Router({ mergeParams: true }); // mergeParams exposes :organizerId from parent router

// ---------------------------------------------------------------------------
// Validation middleware factory
// ---------------------------------------------------------------------------

/** Runs validation rules and short-circuits with 400 if any fail. */
const validate = rules => [
  ...rules,
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
    next();
  },
];

// ---------------------------------------------------------------------------
// Shared rules
// ---------------------------------------------------------------------------

const isObjectId = field =>
  field.isMongoId().withMessage(`${field.builder.fields[0]} must be a valid ObjectId`);

const organizerRule  = () => isObjectId(param('organizationId'));
const fanProfileRule = () => isObjectId(param('fanProfileId'));

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/**
 * GET /organizers/:organizerId/fans
 *
 * Query params:
 *   search, tags, source, emailOptIn, smsOptIn,
 *   minSpend, maxSpend, city, country,
 *   sortBy, sortDir, page, limit
 */
router.get(
  '/',
  validate([
    organizerRule(),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
    query('minSpend').optional().isFloat({ min: 0 }).toFloat(),
    query('maxSpend').optional().isFloat({ min: 0 }).toFloat(),
    query('sortBy').optional().isIn([
      'metrics.totalSpent',
      'metrics.totalOrders',
      'createdAt',
      'metrics.lastPurchaseAt',
      'metrics.engagementScore',
    ]),
    query('sortDir').optional().isIn(['asc', 'desc']),
    query('emailOptIn').optional().isBoolean(),
    query('smsOptIn').optional().isBoolean(),
  ]),
  fanController.listFans
);

/**
 * POST /organizers/:organizerId/fans/:fanProfileId/tags
 * Body: { tag: string }
 */
router.post(
  '/:fanProfileId/tags',
  validate([
    organizerRule(),
    fanProfileRule(),
    body('tag').isString().trim().notEmpty().withMessage('tag is required'),
  ]),
  fanController.addTag
);

/**
 * DELETE /organizers/:organizerId/fans/:fanProfileId/tags/:tag
 */
router.delete(
  '/:fanProfileId/tags/:tag',
  validate([
    organizerRule(),
    fanProfileRule(),
    param('tag').isString().trim().notEmpty(),
  ]),
  fanController.removeTag
);

/**
 * POST /organizers/:organizerId/fans/tags/bulk
 * Body: { fanProfileIds: string[], tag: string, mode: 'add' | 'remove' }
 */
router.post(
  '/tags/bulk',
  validate([
    organizerRule(),
    body('fanProfileIds')
      .isArray({ min: 1, max: 500 })
      .withMessage('fanProfileIds must be an array of 1–500 ids'),
    body('fanProfileIds.*').isMongoId().withMessage('Each fanProfileId must be a valid ObjectId'),
    body('tag').isString().trim().notEmpty().withMessage('tag is required'),
    body('mode').isIn(['add', 'remove']).withMessage("mode must be 'add' or 'remove'"),
  ]),
  fanController.bulkTag
);

/**
 * POST /organizers/:organizerId/fans/:fanProfileId/notes
 * Body: { content: string }
 */
router.post(
  '/:fanProfileId/notes',
  validate([
    organizerRule(),
    fanProfileRule(),
    body('content').isString().trim().notEmpty().withMessage('Note content is required'),
  ]),
  fanController.addNote
);

/**
 * PATCH /organizers/:organizerId/fans/:fanProfileId/consent
 * Body: { emailOptIn?: boolean, smsOptIn?: boolean }
 */
router.patch(
  '/:fanProfileId/consent',
  validate([
    organizerRule(),
    fanProfileRule(),
    body('emailOptIn').optional().isBoolean().withMessage('emailOptIn must be boolean'),
    body('smsOptIn').optional().isBoolean().withMessage('smsOptIn must be boolean'),
    body().custom((_, { req }) => {
      if (req.body.emailOptIn === undefined && req.body.smsOptIn === undefined)
        throw new Error('Provide at least one of emailOptIn or smsOptIn');
      return true;
    }),
  ]),
  fanController.updateConsent
);

router.get('/export', fanController.exportFansToCSV);

// Individual fan details route
router.get(
  '/:fanProfileId',
  getFanDetails
);



// Import fans in JSON
router.post(
  '/import',
  validate([organizerRule()]),
  fanController.importFansController
);

router.post(
  '/import/csv',
  validate([organizerRule()]),
  upload.single('file'),
  fanController.importFansFromCSV
);

/**
 * Update Fan Profile
 */
router.post(
  '/create',
  validate([
    body('email').isEmail().withMessage('Valid email required'),
    body('displayName').notEmpty().withMessage('Name is required'),
  ]),
  fanController.createFan
);

router.patch(
  '/:fanProfileId',
  validate([
    body('displayName').optional().trim().notEmpty(),
    body('gender').optional().isIn(['Male', 'Female', 'Non-binary', 'Other', 'Prefer not to say']),
    body('dob').optional().isISO8601().toDate(),
    body('city').optional().trim(),
    body('state').optional().trim(),
  ]),
  fanController.updateProfile
);

router.post("/:fanProfileId/notes", fanController.addFanNote);
router.delete("/:fanProfileId/notes/:noteId", fanController.deleteFanNote);

/**
 * Delete Fan Profile (Soft Delete)
 */
router.delete(
  '/:fanProfileId',
  fanController.deleteProfile
);

export default router;