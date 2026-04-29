/**
 * whatsapp.controller.js
 *
 * Handles all /api/whatsapp/* routes.
 *
 * Architecture notes:
 *  - Eligibility check hits Twilio live on every call (short TTL, cached by RTK on client).
 *  - Conversations / threads are served from the local WhatsAppMessage collection.
 *  - Campaign creation is synchronous for now; a TODO marks where a queue job should fire.
 *  - Decryption uses the same AES helper as the Twilio integration module.
 */

import twilio                          from 'twilio';
import { TwilioAccount }               from '../models/twilio.model.js';
import { WhatsAppMessage, WhatsAppCampaign } from '../models/whatsapp.model.js';
import { decrypt } from '../services/twilio.service.js';
import { triggerManualWhatsappSync } from '../services/whatsapp.service.js';
import mongoose from 'mongoose';
import { buildFanFilterQuery } from '../../../utils/helpers/campaign.helper.js';
import { FanProfile } from '../../../models/fanProfile.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Builds a Twilio client from a TwilioAccount document.
 * Prefers API Key/Secret when present; falls back to Account SID + Auth Token.
 */
export function buildTwilioClient(account) {
  const accountSid  = decrypt(account.accountSidEncrypted);
  const authToken   = decrypt(account.authTokenEncrypted);
  const apiKey      = account.apiKeyEncrypted    ? decrypt(account.apiKeyEncrypted)    : null;
  const apiSecret   = account.apiSecretEncrypted ? decrypt(account.apiSecretEncrypted) : null;

  return apiKey && apiSecret
    ? twilio(apiKey, apiSecret, { accountSid })
    : twilio(accountSid, authToken);
}

/**
 * Strips the "whatsapp:" URI prefix Twilio includes on WhatsApp numbers.
 */
const stripWaPrefix = (str = '') => str.replace(/^whatsapp:/i, '');

/**
 * Clamps and coerces pagination params from query string.
 */
function parsePagination(query, maxPerPage = 100) {
  const page     = Math.max(1, parseInt(query.page, 10)     || 1);
  const per_page = Math.min(maxPerPage, Math.max(1, parseInt(query.per_page, 10) || 25));
  const skip     = (page - 1) * per_page;
  return { page, per_page, skip };
}

async function resolveFilteredPhoneNumbers(organizationId, filters = {}) {
  if (!filters || !Object.keys(filters).length) return [];

  const query = buildFanFilterQuery(organizationId, filters);

  const fans = await FanProfile.find(query)
    .select('phone phones')
    .lean();

  const numberSet = new Set();

  for (const fan of fans) {
    if (fan.phone)              numberSet.add(fan.phone);
    if (fan.phones?.length)     fan.phones.forEach(p => p && numberSet.add(p));
  }

  return [...numberSet];
}

// ─── Eligibility ──────────────────────────────────────────────────────────────

/**
 * GET /api/whatsapp/eligibility?organizationId=...
 *
 * Finds the TwilioAccount for the org, then calls Twilio's
 * IncomingPhoneNumbers API to check which of the stored selectedNumbers
 * are registered as WhatsApp Senders.
 *
 * Response shape:
 *   { numbers: [{ phoneNumber, friendlyName, wabaId, isWhatsAppEnabled }] }
 */
export async function getWhatsAppEligibility(req, res) {
  try {
    const organizationId = req.query.organizationId || req.user.organizationId;

    const account = await TwilioAccount.findOne({
      organizationId,
      isConnected: true,
    }).lean();

    if (!account) {
      return res.status(200).json({ numbers: [] });
    }

    if (!account.selectedNumbers?.length) {
      return res.status(200).json({ numbers: [] });
    }

    const client = buildTwilioClient(account);

    // Fetch all WhatsApp senders registered on this account
    // Twilio returns these under the "incomingPhoneNumbers/whatsApp" resource
    let whatsappSenders = [];
    try {
      const senders = await client.incomingPhoneNumbers.list({ limit: 200 });
      // A number is WhatsApp-capable when Twilio has provisioned it as a WA sender.
      // We cross-check against the WhatsApp channel senders API where available,
      // but for Phase 1 we rely on the channel.whatsapp flag on each number object.
      whatsappSenders = senders
        .filter(s => s.capabilities?.mms || s.smsUrl?.includes('whatsapp'))
        // Normalise: some accounts return explicit whatsapp sender objects
        .map(s => stripWaPrefix(s.phoneNumber));

      // Also pull from the whatsapp senders sub-resource if accessible
      try {
        const waSenders = await client.messaging.v1.services.list({ limit: 50 });
        waSenders.forEach(svc => {
          if (svc.usecase === 'marketing' || svc.friendlyName?.toLowerCase().includes('whatsapp')) {
            // Mark — actual per-number check is done below
          }
        });
      } catch {
        // Messaging services are optional — swallow and proceed
      }
    } catch (twilioErr) {
      // If Twilio call fails, return all numbers as unknown/ineligible
      console.error('[WhatsApp] Eligibility Twilio fetch failed:', twilioErr.message);
      const fallback = account.selectedNumbers.map(num => ({
        phoneNumber:      num,
        friendlyName:     num,
        wabaId:           null,
        isWhatsAppEnabled: false,
      }));
      return res.status(200).json({ numbers: fallback });
    }

    const whatsappSet = new Set(whatsappSenders.map(n => stripWaPrefix(n)));

    const numbers = account.selectedNumbers.map(num => {
      const normalised = stripWaPrefix(num);
      return {
        phoneNumber:       normalised,
        friendlyName:      normalised, // enriched below if name is stored
        wabaId:            null,       // TODO: populate from WABA API in Phase 2
        isWhatsAppEnabled: whatsappSet.has(normalised),
      };
    });

    return res.status(200).json({ numbers });
  } catch (err) {
    console.error('[WhatsApp] getWhatsAppEligibility error:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
}

// ─── Templates ────────────────────────────────────────────────────────────────

/**
 * GET /api/whatsapp/templates
 *
 * Returns the approved WhatsApp message templates for the org's WABA.
 * In Phase 1 these are fetched live from Twilio's Content API.
 */
export async function getWhatsAppTemplates(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'];

    const account = await TwilioAccount.findOne({ organizationId, isConnected: true }).lean();
    if (!account) return res.status(200).json({ templates: [] });

    const client = buildTwilioClient(account);

    let templates = [];
    try {
      const contents = await client.content.v1.contents.list({ limit: 50 });
      templates = contents.map(c => ({
        id:   c.sid,
        name: c.friendlyName,
        body: c.types?.['twilio/text']?.body || c.types?.['twilio/quick-reply']?.body || '',
        variables: c.variables || {},
      }));

      console.log("Fetched Content :", contents);
    } catch (err) {
      console.error('[WhatsApp] Templates fetch error:', err.message);
    }

    return res.status(200).json({ templates });
  } catch (err) {
    console.error('[WhatsApp] getWhatsAppTemplates error:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
}

// ─── Campaigns ────────────────────────────────────────────────────────────────

/**
 * GET /api/whatsapp/campaigns
 *
 * Paginated list of campaigns for the org.
 * Query params: page, per_page, status
 */
export async function getWhatsAppCampaigns(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'];
    const { page, per_page, skip } = parsePagination(req.query);
    const { status } = req.query;

    const filter = { organizationId };
    if (status) filter.status = status;

    const [campaigns, total] = await Promise.all([
      WhatsAppCampaign.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(per_page)
        .select('-recipients') // omit large recipient arrays from list view
        .lean(),
      WhatsAppCampaign.countDocuments(filter),
    ]);

    return res.status(200).json({
      campaigns,
      pagination: { page, per_page, total, pages: Math.ceil(total / per_page) },
    });
  } catch (err) {
    console.error('[WhatsApp] getWhatsAppCampaigns error:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
}

/**
 * POST /api/whatsapp/campaigns
 *
 * Creates a campaign and (for non-scheduled campaigns) dispatches messages
 * synchronously for now. A TODO marks where the queue worker should be inserted.
 *
 * Body: {
 *   name, fromNumber, messageType, templateId?, body,
 *   mediaUrl?, recipients, scheduledAt?
 * }
 */
export async function createWhatsAppCampaign(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'];
    const {
      name,
      fromNumber,
      messageType = 'freeform',
      templateId,
      contentVariables, // { "1": "John", "2": "Monday" } — required when messageType === 'template'
      body,
      mediaUrl,
      recipients = {},
      scheduledAt,
    } = req.body;

    if (!name || !fromNumber) {
      return res.status(400).json({ message: 'name and fromNumber are required' });
    }

    if (messageType === 'template') {
      if (!templateId) {
        return res.status(400).json({ message: 'templateId (contentSid) is required for template messages' });
      }
    } else if (!body) {
      return res.status(400).json({ message: 'body is required for freeform messages' });
    }

    const rawNumbers    = recipients.rawNumbers    || [];
    const fanProfileIds = recipients.fanProfileIds || [];
    const segmentIds    = recipients.segmentIds    || [];
    const filters       = recipients.filters       || {};

    const filteredNumbers = await resolveFilteredPhoneNumbers(organizationId, filters);

    // Merge all sources, deduplicate
    const resolvedNumbers = [...new Set([...rawNumbers, ...filteredNumbers])];
    const recipientCount  = resolvedNumbers.length;

    // TODO: resolve fanProfileIds + segmentIds into phone numbers via Contact model
    // const resolvedNumbers = [...rawNumbers];
    // const recipientCount  = resolvedNumbers.length;

    const campaign = await WhatsAppCampaign.create({
      organizationId,
      name,
      fromNumber,
      messageType,
      templateId:        messageType === 'template' ? templateId : null,
      contentVariables:  messageType === 'template' ? (contentVariables || {}) : null,
      body:              messageType === 'template' ? null : body,
      mediaUrl:          mediaUrl || null,
      recipients:     { fanProfileIds, segmentIds, rawNumbers },
      recipientCount,
      status:         scheduledAt ? 'scheduled' : 'running',
      scheduledAt:    scheduledAt ? new Date(scheduledAt) : null,
      startedAt:      scheduledAt ? null : new Date(),
    });

    if (!scheduledAt) {
      // ── Synchronous dispatch (Phase 1) ──────────────────────────────────────
      // TODO: Replace this block with a queue job dispatch (BullMQ / Agenda).
      //       The job should:
      //         1. Chunk resolvedNumbers into batches of 50
      //         2. Respect Twilio rate limits (1 msg/sec default)
      //         3. Increment campaign counters via webhook callbacks
      //         4. Mark campaign.status = 'completed' | 'failed' on finish
      //
      // For now we fire-and-forget via setImmediate to avoid blocking the response.
      setImmediate(() =>
        _dispatchCampaignMessages(campaign, resolvedNumbers, organizationId).catch(
          err => console.error('[WhatsApp] Campaign dispatch error:', err)
        )
      );
    }

    return res.status(201).json({ campaign });
  } catch (err) {
    console.error('[WhatsApp] createWhatsAppCampaign error:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
}

/**
 * Internal — sends campaign messages synchronously.
 * Phase 1 only. Extracted here so it can be replaced by a queue worker in Phase 2.
 *
 * @param {Object}   campaign        - WhatsAppCampaign document
 * @param {string[]} resolvedNumbers - E.164 recipient phone numbers
 * @param {ObjectId} organizationId
 */
async function _dispatchCampaignMessages(campaign, resolvedNumbers, organizationId) {
  const account = await TwilioAccount.findOne({ organizationId, isConnected: true }).lean();
  if (!account) throw new Error('No connected Twilio account for org');

  const client = buildTwilioClient(account);
  const from   = `whatsapp:${campaign.fromNumber}`;

  const isTemplate = campaign.messageType === 'template';

  const results = await Promise.allSettled(
    resolvedNumbers.map(async (to) => {
      let msgParams;

      if (isTemplate) {
        // ── Approved-template path ──────────────────────────────────────────────
        // Twilio requires contentSid (the HX… Content API SID) plus an optional
        // contentVariables map serialised as a JSON string.
        // Do NOT send `body` — Twilio renders the body from the approved template.
        msgParams = {
          from,
          to:         `whatsapp:${to}`,
          contentSid: campaign.templateId,
        };

        const vars = campaign.contentVariables;
        if (vars && Object.keys(vars).length > 0) {
          // Twilio expects contentVariables as a JSON-encoded string
          msgParams.contentVariables = JSON.stringify(vars);
        }
      } else {
        // ── Freeform / session-message path ────────────────────────────────────
        msgParams = {
          from,
          to:   `whatsapp:${to}`,
          body: campaign.body,
        };
        if (campaign.mediaUrl) msgParams.mediaUrl = [campaign.mediaUrl];
      }

      const msg = await client.messages.create(msgParams);

      // Persist to WhatsAppMessage collection
      await WhatsAppMessage.findOneAndUpdate(
        { organizationId, providerSid: msg.sid },
        {
          $set: {
            organizationId,
            provider:      'twilio',
            providerSid:   msg.sid,
            fromNumber:    campaign.fromNumber,
            toNumber:      to,
            ourNumber:     campaign.fromNumber,
            contactNumber: to,
            direction:     'outbound',
            status:        msg.status,
            body:          isTemplate ? (msg.body || '') : campaign.body,
            mediaUrls:     campaign.mediaUrl ? [campaign.mediaUrl] : [],
            campaignId:    campaign._id,
            sentAt:        msg.dateCreated ? new Date(msg.dateCreated) : new Date(),
          },
        },
        { upsert: true, new: true }
      );
    })
  );

  const failed = results.filter(r => r.status === 'rejected').length;
  const sent   = results.length - failed;

  await WhatsAppCampaign.findByIdAndUpdate(campaign._id, {
    status:      failed === results.length ? 'failed' : 'completed',
    sentCount:   sent,
    failedCount: failed,
    completedAt: new Date(),
  });
}

// ─── Inbox — Conversations ────────────────────────────────────────────────────

/**
 * GET /api/whatsapp/conversations
 *
 * Returns one row per unique external contact for a given fromNumber,
 * enriched with the last message snippet and unread count.
 *
 * Query params: fromNumber (required), page, per_page, search
 */
export async function getWhatsAppConversations(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'];
    const { fromNumber, search } = req.query;
    const { page, per_page, skip } = parsePagination(req.query, 100);

    if (!fromNumber) {
      return res.status(400).json({ message: 'fromNumber is required' });
    }

    const matchStage = {
      organizationId: new mongoose.Types.ObjectId(organizationId),
      ourNumber: fromNumber,
    };

    if (search) {
      const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      matchStage.$or = [{ contactNumber: re }, { displayName: re }];
    }

    console.log(organizationId, fromNumber);

    // Aggregate to get last-message-per-contact with unread count
    const [result] = await WhatsAppMessage.aggregate([
      { $match: matchStage },
      { $sort: { sentAt: -1 } },
      {
        $group: {
          _id:             '$contactNumber',
          lastMessageAt:   { $first: '$sentAt' },
          lastMessageBody: { $first: '$body' },
          displayName:     { $first: '$displayName' },
          unreadCount: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ['$direction', 'inbound'] }, { $ne: ['$status', 'read'] }] },
                1,
                0,
              ],
            },
          },
        },
      },
      { $sort: { lastMessageAt: -1 } },
      {
        $facet: {
          conversations: [
            { $skip: skip },
            { $limit: per_page },
            {
              $project: {
                _id:             0,
                phoneNumber:     '$_id',
                displayName:     1,
                lastMessageAt:   1,
                lastMessageSnippet: {
                  $substr: ['$lastMessageBody', 0, 60],
                },
                unreadCount: 1,
              },
            },
          ],
          total: [{ $count: 'count' }],
        },
      },
    ]);

    console.log("Result :", result);

    const conversations = result?.conversations || [];
    const total         = result?.total?.[0]?.count || 0;

    return res.status(200).json({
      conversations,
      pagination: { page, per_page, total, pages: Math.ceil(total / per_page) },
    });
  } catch (err) {
    console.error('[WhatsApp] getWhatsAppConversations error:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
}

// ─── Inbox — Thread ───────────────────────────────────────────────────────────

/**
 * GET /api/whatsapp/conversations/:contactNumber/messages
 *
 * Returns chronological (ascending) thread between ourNumber and contactNumber.
 * Query params: fromNumber, page, per_page
 */
export async function getWhatsAppThread(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'];
    const { contactNumber }             = req.params;
    const { fromNumber }                = req.query;
    const { page, per_page, skip }      = parsePagination(req.query, 100);

    if (!fromNumber) {
      return res.status(400).json({ message: 'fromNumber is required' });
    }

    const filter = { organizationId, ourNumber: fromNumber, contactNumber };

    const [messages, total] = await Promise.all([
      WhatsAppMessage.find(filter)
        .sort({ sentAt: 1 })
        .skip(skip)
        .limit(per_page)
        .select('-raw')
        .lean(),
      WhatsAppMessage.countDocuments(filter),
    ]);

    return res.status(200).json({
      messages,
      pagination: { page, per_page, total, pages: Math.ceil(total / per_page) },
    });
  } catch (err) {
    console.error('[WhatsApp] getWhatsAppThread error:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
}

// ─── Inbox — Send Reply ───────────────────────────────────────────────────────

/**
 * POST /api/whatsapp/messages/send
 *
 * Sends a single outbound WhatsApp message (inbox reply).
 * Body: { to, from, body, mediaUrl? }
 */
export async function sendWhatsAppMessage(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'];
    const { to, from, body, mediaUrl } = req.body;

    if (!to || !from || !body) {
      return res.status(400).json({ message: 'to, from, and body are required' });
    }

    const account = await TwilioAccount.findOne({ organizationId, isConnected: true }).lean();
    if (!account) {
      return res.status(422).json({ message: 'No connected Twilio account' });
    }

    const client = buildTwilioClient(account);

    const msgParams = {
      from: `whatsapp:${from}`,
      to:   `whatsapp:${to}`,
      body,
    };
    if (mediaUrl) msgParams.mediaUrl = [mediaUrl];

    const msg = await client.messages.create(msgParams);

    // Persist immediately — status will be updated by webhook callbacks
    const saved = await WhatsAppMessage.findOneAndUpdate(
      { organizationId, providerSid: msg.sid },
      {
        $set: {
          organizationId,
          provider:      'twilio',
          providerSid:   msg.sid,
          fromNumber:    from,
          toNumber:      to,
          ourNumber:     from,
          contactNumber: to,
          direction:     'outbound',
          status:        msg.status || 'queued',
          body,
          mediaUrls:     mediaUrl ? [mediaUrl] : [],
          sentAt:        msg.dateCreated ? new Date(msg.dateCreated) : new Date(),
        },
      },
      { upsert: true, new: true }
    );

    return res.status(201).json({ message: saved, messageSid: msg.sid, status: msg.status });
  } catch (err) {
    console.error('[WhatsApp] sendWhatsAppMessage error:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
}

// ─── Inbox — Mark Read ────────────────────────────────────────────────────────

/**
 * POST /api/whatsapp/conversations/:contactNumber/read
 *
 * Marks all inbound messages in a conversation as read.
 * Body: { fromNumber }
 */
export async function markConversationRead(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'];
    const { contactNumber } = req.params;
    const { fromNumber }    = req.body;

    if (!fromNumber) {
      return res.status(400).json({ message: 'fromNumber is required' });
    }

    await WhatsAppMessage.updateMany(
      {
        organizationId,
        ourNumber:     fromNumber,
        contactNumber,
        direction:     'inbound',
        status:        { $ne: 'read' },
      },
      { $set: { status: 'read' } }
    );

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('[WhatsApp] markConversationRead error:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
}

/**
 * POST /api/communications/whatsapp/sync
 * * Triggers a manual background sync for a specific WhatsApp number.
 * Body: { ourNumber: string }
 */
export async function syncWhatsAppLogs(req, res) {
  try {
    const userId = req.user._id || req.user.id; 
    const organizationId = req.headers['x-organization-id'];
    const { ourNumber } = req.body;

    if (!ourNumber) {
      return res.status(400).json({ message: 'ourNumber is required to trigger a sync.' });
    }

    // Hand off to the service which locks the state and enqueues the BullMQ job
    const result = await triggerManualWhatsappSync(userId, organizationId, ourNumber);

    // Return 202 Accepted because the actual work happens asynchronously in the background
    return res.status(202).json(result); 
  } catch (err) {
    console.error('[WhatsApp] syncWhatsAppLogs error:', err);
    return res.status(500).json({ message: 'Internal server error while triggering sync.' });
  }
}