import * as campaignService from '../services/CampaignServices/campaign.service.js';

const ok  = (res, data, status = 200) => res.status(status).json({ success: true,  data });
const err = (res, message, status = 400) => res.status(status).json({ success: false, message });

export async function createCampaign(req, res) {
  try {
    const { organizationId, ...payload } = req.body;
    if (!organizationId) return err(res, 'organizationId is required in body');

    const campaign = await campaignService.createCampaign(
      organizationId,
      req.user._id, // Keep tracking who created it
      payload
    );
    ok(res, campaign, 201);
  } catch (e) { err(res, e.message); }
}

export async function updateCampaign(req, res) {
  try {
    const { organizationId, ...payload } = req.body;
    if (!organizationId) return err(res, 'organizationId is required in body');

    const campaign = await campaignService.updateCampaign(
      organizationId,
      req.params.id,
      payload
    );
    ok(res, campaign);
  } catch (e) { err(res, e.message); }
}

export async function listCampaigns(req, res) {
  try {
    const { organizationId, page, limit, status } = req.query;
    if (!organizationId) return err(res, 'organizationId is required in query');

    const result = await campaignService.listCampaigns(
      organizationId,
      { page: Number(page) || 1, limit: Number(limit) || 20, status }
    );
    ok(res, result);
  } catch (e) { err(res, e.message); }
}

export async function getCampaign(req, res) {
  try {
    const { organizationId } = req.query;
    if (!organizationId) return err(res, 'organizationId is required in query');

    const campaign = await campaignService.getCampaign(organizationId, req.params.id);
    if (!campaign) return err(res, 'Campaign not found', 404);
    ok(res, campaign);
  } catch (e) { err(res, e.message); }
}

export async function launchCampaign(req, res) {
  try {
    const { organizationId } = req.body;
    if (!organizationId) return err(res, 'organizationId is required in body');

    const campaign = await campaignService.launchCampaign(organizationId, req.params.id);
    ok(res, campaign);
  } catch (e) { err(res, e.message); }
}

export async function pauseCampaign(req, res) {
  try {
    const { organizationId } = req.body;
    if (!organizationId) return err(res, 'organizationId is required in body');

    const campaign = await campaignService.pauseCampaign(organizationId, req.params.id);
    ok(res, campaign);
  } catch (e) { err(res, e.message); }
}

export async function resumeCampaign(req, res) {
  try {
    const { organizationId } = req.body;
    if (!organizationId) return err(res, 'organizationId is required in body');

    const campaign = await campaignService.resumeCampaign(organizationId, req.params.id);
    ok(res, campaign);
  } catch (e) { err(res, e.message); }
}

export async function cancelCampaign(req, res) {
  try {
    const { organizationId } = req.body;
    if (!organizationId) return err(res, 'organizationId is required in body');

    const campaign = await campaignService.cancelCampaign(organizationId, req.params.id);
    ok(res, campaign);
  } catch (e) { err(res, e.message); }
}

export async function deleteCampaign(req, res) {
  try {
    const { organizationId } = req.query;
    if (!organizationId) return err(res, 'organizationId is required in query');

    await campaignService.deleteCampaign(organizationId, req.params.id);
    ok(res, { deleted: true });
  } catch (e) { err(res, e.message); }
}

export async function previewAudience(req, res) {
  try {
    const { organizationId, audienceFilter } = req.body;
    if (!organizationId) return err(res, 'organizationId is required in body');

    const result = await campaignService.previewAudience(
      organizationId,
      audienceFilter ?? {}
    );
    ok(res, result);
  } catch (e) { err(res, e.message); }
}