/**
 * master_comms.routes.js
 *
 * Serves the three provider-agnostic read endpoints that power the
 * unified Communications feed. All queries go directly to the
 * MasterCall and MasterSms collections — never back to JustCall or Twilio APIs.
 *
 * Mount in your main Express app:
 *   import masterCommsRoutes from './modules/communications/master_comms.routes.js';
 *   app.use('/api/comms', authenticate, masterCommsRoutes);
 *
 * Full route table:
 *   GET /api/comms/master/calls    → getMasterCalls
 *   GET /api/comms/master/sms      → getMasterSms
 *   GET /api/comms/master/summary  → getMasterSummary
 */

import { Router } from 'express';
import * as controller from './controllers/masterComms.controller.js';
import whatsappRouter from './whatsapp.routes.js';
import { protect } from '../../middleware/auth.middleware.js';

const router = Router();
router.use(protect);

router.get('/master/calls',   controller.getMasterCalls);
router.get('/master/sms',     controller.getMasterSms);
router.get('/master/summary', controller.getMasterSummary);
router.use('/whatsapp', whatsappRouter);


export default router;