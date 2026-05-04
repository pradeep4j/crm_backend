import { Router } from 'express';

import campaignRoutes        from './routes/campaign.routes.js';
import segmentRoutes         from './routes/segment.routes.js';
import campaignMessageRoutes from './routes/campaignMessage.routes.js';
import templateRoutes        from './routes/template.routes.js';
import sendLogRoutes         from './routes/sendLog.routes.js';
import engagementRoutes      from './routes/engagement.routes.js';
import attributionRoutes     from './routes/attribution.routes.js';
import { protect } from '../../middleware/auth.middleware.js';

const router = Router();
router.use(protect);

router.use('/', campaignRoutes);
router.use('/:campaignId/messages', campaignMessageRoutes);
router.use('/segments', segmentRoutes);
router.use('/templates', templateRoutes);
router.use('/send-logs', sendLogRoutes);
router.use('/engagements', engagementRoutes);
router.use('/attributions', attributionRoutes);

export default router;

/*
  Mount in your main app.js:

  import campaignModule from './campaign-module/index.js';
  app.use('/api/v1', campaignModule);

  Full endpoint reference:

  CAMPAIGNS
    POST    /api/v1/campaigns
    GET     /api/v1/campaigns                  ?status=&eventId=
    GET     /api/v1/campaigns/:id
    PATCH   /api/v1/campaigns/:id
    DELETE  /api/v1/campaigns/:id
    PATCH   /api/v1/campaigns/:id/status

  MESSAGES (nested)
    POST    /api/v1/campaigns/:campaignId/messages
    GET     /api/v1/campaigns/:campaignId/messages
    PATCH   /api/v1/campaigns/:campaignId/messages/reorder
    GET     /api/v1/campaigns/:campaignId/messages/:messageId
    PATCH   /api/v1/campaigns/:campaignId/messages/:messageId
    DELETE  /api/v1/campaigns/:campaignId/messages/:messageId

  SEGMENTS
    POST    /api/v1/segments
    GET     /api/v1/segments
    GET     /api/v1/segments/:id
    PATCH   /api/v1/segments/:id
    DELETE  /api/v1/segments/:id
    POST    /api/v1/segments/:id/evaluate

  TEMPLATES
    POST    /api/v1/templates
    GET     /api/v1/templates
    GET     /api/v1/templates/:id
    PATCH   /api/v1/templates/:id
    DELETE  /api/v1/templates/:id

  SEND LOGS (append-only)
    POST    /api/v1/send-logs
    GET     /api/v1/send-logs/campaign/:campaignId
    GET     /api/v1/send-logs/campaign/:campaignId/summary
    GET     /api/v1/send-logs/message/:messageId

  ENGAGEMENT
    POST    /api/v1/engagements                (upsert)
    GET     /api/v1/engagements/campaign/:campaignId
    GET     /api/v1/engagements/campaign/:campaignId/summary

  ATTRIBUTION
    POST    /api/v1/attributions
    GET     /api/v1/attributions/campaign/:campaignId
    GET     /api/v1/attributions/campaign/:campaignId/summary
*/
