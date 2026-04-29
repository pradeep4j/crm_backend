import { Router } from 'express';
import * as campaign  from '../controllers/campaign.controller.js';
import * as tracking  from '../controllers/tracking.controller.js';
import { handleSNSNotification } from '../services/CampaignServices/ses.service.js';
import { getAudienceCount } from '../modules/communications/controllers/audience.controller.js';

// ---------------------------------------------------------------------------
// Assumes req.user is populated by your auth middleware upstream
// ---------------------------------------------------------------------------

const router = Router();

// ===== Campaign CRUD =====
router.post(  '/',                        campaign.createCampaign);
router.get(   '/',                        campaign.listCampaigns);
router.get(   '/:id',                     campaign.getCampaign);
router.patch( '/:id',                     campaign.updateCampaign);
router.delete('/:id',                     campaign.deleteCampaign);

// ===== Campaign lifecycle =====
router.post(  '/:id/launch',              campaign.launchCampaign);
router.post(  '/:id/pause',               campaign.pauseCampaign);
router.post(  '/:id/resume',              campaign.resumeCampaign);
router.post(  '/:id/cancel',              campaign.cancelCampaign);

// ===== Audience preview =====
router.post(  '/audience/preview',        campaign.previewAudience);

// ===== Tracking (no auth — called by email clients and browsers) =====
router.get(   '/track/open/:jobId',       tracking.trackOpen);
router.get(   '/track/click/:jobId/:linkId', tracking.trackClick);

// ===== SES / SNS Webhook =====
// Register this URL in your SNS topic subscription.
// SNS sends raw POST with Content-Type: text/plain (the JSON is the body).
router.post('/webhooks/ses', async (req, res) => {
  try {
    // Express doesn't parse SNS bodies by default — use express.text() middleware
    // on this route: router.post('/webhooks/ses', express.text({ type: '*/*' }), ...)
    const result = await handleSNSNotification(req.body);
    res.json(result);
  } catch (e) {
    console.error('[SNS webhook]', e.message);
    res.status(500).json({ error: e.message });
  }
});

router.get('/audience/count', getAudienceCount);


export default router;