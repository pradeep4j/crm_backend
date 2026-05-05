/**
 * campaignLinkWorker.js
 *
 * BullMQ worker for the `campaign-link-dispatch` queue.
 *
 * Each job:
 *   1. Looks up the org's connected TwilioAccount
 *   2. Sends the form-link as a WhatsApp template message via Twilio
 *   3. Writes / upserts a WhatsAppMessage record (mirrors _dispatchCampaignMessages)
 *   4. Updates CampaignLink → delivery_status + sent_at  (or failure_reason on error)
 *
 * Start this process separately from your API server:
 *   node src/workers/campaignLinkWorker.js
 *
 * Or import and call startCampaignLinkWorker() from your app bootstrap if you
 * prefer a single-process setup.
 */

import { Worker, MetricsTime } from 'bullmq';
import twilio                  from 'twilio';
import { bullMQConnection } from '../../queues/eventbriteSync.queue.js';
import { TwilioAccount } from '../../modules/communications/models/twilio.model.js';
import { WhatsAppMessage } from '../../modules/communications/models/whatsapp.model.js';
import CampaignLink         from '../../modules/missingCampaign/models/missingDataCampaigns.model.js';
import { decrypt } from '../../modules/communications/services/twilio.service.js';

import { CAMPAIGN_LINK_QUEUE } from '../../queues/MissingDataCampaign/formCampaign.queue.js';
import { connectDB } from '../../config/db.js';

import url from 'url';
import path from 'path';
import { FanProfile } from '../../models/fanProfile.js';

// ─── Config ───────────────────────────────────────────────────────────────────

const FORM_BASE_URL          = process.env.FRONTEND_BASE_URL + '/prize';
// const FORM_BASE_URL          = 'https://bollywoodclubx.com/prize';
const WA_TEMPLATE_CONTENT_SID = process.env.WA_FORM_LINK_TEMPLATE_SID; // HX… Content API SID
const WA_FROM_NUMBER          = process.env.WA_FROM_NUMBER;             // E.164, no whatsapp: prefix

// ─── Twilio client factory (mirrors createWhatsAppCampaign's buildTwilioClient) ─

function buildTwilioClient(account) {
  // Prefer scoped API key if available; fall back to account SID + auth token
  if (account.apiKeyEncrypted && account.apiSecretEncrypted) {
    return twilio(
      decrypt(account.apiKeyEncrypted),
      decrypt(account.apiSecretEncrypted),
      { accountSid: decrypt(account.accountSidEncrypted) }
    );
  }

  return twilio(
    decrypt(account.accountSidEncrypted),
    decrypt(account.authTokenEncrypted)
  );
}

// ─── Job processor ────────────────────────────────────────────────────────────

// ── Gibberish detection ────────────────────────────────────────────────────
function isValidName(name) {
  if (!name || typeof name !== 'string') return false;

  const trimmed = name.trim();

  // Must be between 2 and 50 characters
  if (trimmed.length < 2 || trimmed.length > 50) return false;

  // Must not be all digits
  if (/^\d+$/.test(trimmed)) return false;

  // Must contain only letters, spaces, hyphens, apostrophes, and dots
  // (covers names like "O'Brien", "Jean-Paul", "Dr. Smith")
  if (!/^[\p{L}\s'\-\.]+$/u.test(trimmed)) return false;

  // Must contain at least one vowel (filters "xkqzpf" style garbage)
  if (!/[aeiouAEIOUàèìòùáéíóúäëïöüÀÈÌÒÙÁÉÍÓÚÄËÏÖÜ]/u.test(trimmed)) return false;

  // Consonant ratio: if >75% of letters are consonants, likely gibberish
  const letters = trimmed.replace(/[^a-zA-Z]/g, '');
  if (letters.length > 0) {
    const vowels = (letters.match(/[aeiouAEIOU]/g) || []).length;
    const consonantRatio = (letters.length - vowels) / letters.length;
    if (consonantRatio > 0.75) return false;
  }

  // Repeated character run: "aaaaaaa", "zzzzzz" etc.
  if (/(.)\1{4,}/.test(trimmed)) return false;

  return true;
}

async function processCampaignLinkJob(job) {
  const {
    organizationId,
    fan_id,
    link_token,
    campaign_id,
    recipient,
    jwt_token,
    expires_at,
    missing_fields,
  } = job.data;

  const toPhone = recipient.whatsapp || recipient.phone;

  if (!toPhone) {
    await _markFailed(link_token, 'NO_PHONE', 'Recipient has no whatsapp / phone number.');
    return;
  }

  // ── 1. Fetch TwilioAccount for this org ──────────────────────────────────
  const account = await TwilioAccount.findOne({
    organizationId,
    isConnected: true,
  }).lean();

  if (!account) {
    await _markFailed(link_token, 'NO_TWILIO_ACCOUNT', 'No connected Twilio account for organisation.');
    throw new Error(`[campaignLinkWorker] No connected TwilioAccount for org ${organizationId}`);
  }

  const client = buildTwilioClient(account);
  const fromNumber = WA_FROM_NUMBER || account.selectedNumbers?.[0];

  if (!fromNumber) {
    await _markFailed(link_token, 'NO_FROM_NUMBER', 'WA_FROM_NUMBER env var not set and no selectedNumbers on account.');
    throw new Error('[campaignLinkWorker] No from-number configured.');
  }

  // ── 2. Fetch fan's display name ──────────────────────────────────────────
  let fanName = null;
  try {
    const fan = await FanProfile.findById(fan_id).select('displayName').lean();
    const candidate = fan?.displayName?.trim();
    if (isValidName(candidate)) {
      const firstName = candidate.split(/\s+/)[0];
      fanName = firstName.charAt(0).toUpperCase() + firstName.slice(1).toLowerCase();
    } else {
      job.log(`[campaignLinkWorker] Discarding displayName "${candidate}" for fan ${fan_id} — failed validation.`);
    }
  } catch (err) {
    // Non-fatal: proceed without name
    job.log(`[campaignLinkWorker] Could not fetch FanProfile for ${fan_id}: ${err.message}`);
  }

  // ── 3. Build template variables ──────────────────────────────────────────
  // Template:
  //   Hey {{2}}!
  //   We're updating our records...
  //   (Button URL contains {{1}} = jwt_token)
  const templateVars = { '1': jwt_token };
  if (fanName) templateVars['2'] = fanName;

  const contentVariables = JSON.stringify(templateVars);

  // ── 4. Send via Twilio ───────────────────────────────────────────────────
  let msg;
  try {
    msg = await client.messages.create({
      from:             `whatsapp:${fromNumber}`,
      to:               `whatsapp:${toPhone}`,
      contentSid:       WA_TEMPLATE_CONTENT_SID,
      contentVariables,
    });
  } catch (twilioErr) {
    const isFinalAttempt = job.attemptsMade >= (job.opts.attempts ?? 3) - 1;
    if (isFinalAttempt) {
      await _markFailed(
        link_token,
        `TWILIO_${twilioErr.code ?? 'ERROR'}`,
        twilioErr.message
      );
    }
    throw twilioErr;
  }

  // ── 5. Persist WhatsAppMessage ───────────────────────────────────────────
  await WhatsAppMessage.findOneAndUpdate(
    { organizationId, providerSid: msg.sid },
    {
      $set: {
        organizationId,
        provider:      'twilio',
        providerSid:   msg.sid,
        fromNumber,
        toNumber:      toPhone,
        ourNumber:     fromNumber,
        contactNumber: toPhone,
        direction:     'outbound',
        status:        msg.status,
        body:          msg.body || '',
        mediaUrls:     [],
        campaignId:    null,
        fanProfileId:  fan_id,
        sentAt:        msg.dateCreated ? new Date(msg.dateCreated) : new Date(),
      },
    },
    { upsert: true, new: true }
  );

  // ── 6. Update CampaignLink → sent ────────────────────────────────────────
  await CampaignLink.updateOne(
    { link_token },
    {
      $set: {
        delivery_status: 'sent',
        status:          'sent',
        sent_at:         new Date(),
        failure_reason:  null,
        updatedAt:       new Date(),
      },
    }
  );

  job.log(`Sent to whatsapp:${toPhone} — Twilio SID: ${msg.sid} — name used: ${fanName ?? '(none)'}`);
}

// /**
//  * @param {import('bullmq').Job} job
//  */
// async function processCampaignLinkJob(job) {
//   const {
//     organizationId,
//     fan_id,
//     link_token,
//     campaign_id,
//     recipient,
//     jwt_token,
//     expires_at,
//     missing_fields,
//   } = job.data;

//   const toPhone = recipient.whatsapp || recipient.phone;

//   if (!toPhone) {
//     // No reachable number — mark as failed immediately, don't retry.
//     await _markFailed(link_token, 'NO_PHONE', 'Recipient has no whatsapp / phone number.');
//     return;
//   }

//   // ── 1. Fetch TwilioAccount for this org ──────────────────────────────────
//   const account = await TwilioAccount.findOne({
//     organizationId,
//     isConnected: true,
//   }).lean();

//   if (!account) {
//     // Hard fail — no Twilio credentials, no point retrying until fixed
//     await _markFailed(link_token, 'NO_TWILIO_ACCOUNT', 'No connected Twilio account for organisation.');
//     throw new Error(`[campaignLinkWorker] No connected TwilioAccount for org ${organizationId}`);
//   }

//   const client   = buildTwilioClient(account);
//   const fromNumber = WA_FROM_NUMBER || account.selectedNumbers?.[0];

//   if (!fromNumber) {
//     await _markFailed(link_token, 'NO_FROM_NUMBER', 'WA_FROM_NUMBER env var not set and no selectedNumbers on account.');
//     throw new Error('[campaignLinkWorker] No from-number configured.');
//   }

//   // ── 2. Build template variables ──────────────────────────────────────────
//   // Adjust variable keys to match your approved Twilio Content template.
//   // Typical shape for a "complete your profile" link template:
//   //   {{1}} = form URL
//   //   {{2}} = comma-joined list of missing fields (optional, for personalisation)
//   const formUrl = `${FORM_BASE_URL}?token=${jwt_token}`;

// //   const contentVariables = JSON.stringify({
// //     '1': formUrl,
// //     '2': missing_fields.join(', '),
// //   });

//   const contentVariables = JSON.stringify({ '1': jwt_token });

//   // ── 3. Send via Twilio ───────────────────────────────────────────────────
//   let msg;
//   try {
//     msg = await client.messages.create({
//       from:             `whatsapp:${fromNumber}`,
//       to:               `whatsapp:${toPhone}`,
//       contentSid:       WA_TEMPLATE_CONTENT_SID,
//       contentVariables,
//     });
//   } catch (twilioErr) {
//     // Twilio errors are transient (rate-limit, network) or permanent (bad number).
//     // BullMQ will retry based on the queue's backoff config.
//     // On final attempt, mark the link as failed.
//     const isFinalAttempt = job.attemptsMade >= (job.opts.attempts ?? 3) - 1;

//     if (isFinalAttempt) {
//       await _markFailed(
//         link_token,
//         `TWILIO_${twilioErr.code ?? 'ERROR'}`,
//         twilioErr.message
//       );
//     }

//     throw twilioErr; // let BullMQ handle the retry
//   }

//   // ── 4. Persist WhatsAppMessage (upsert — idempotent on providerSid) ──────
//   await WhatsAppMessage.findOneAndUpdate(
//     { organizationId, providerSid: msg.sid },
//     {
//       $set: {
//         organizationId,
//         provider:      'twilio',
//         providerSid:   msg.sid,
//         fromNumber,
//         toNumber:      toPhone,
//         ourNumber:     fromNumber,
//         contactNumber: toPhone,
//         direction:     'outbound',
//         status:        msg.status,
//         body:          msg.body || '',
//         mediaUrls:     [],
//         campaignId:    null,       // this is a transactional send, not a WhatsAppCampaign
//         fanProfileId:  fan_id,
//         sentAt:        msg.dateCreated ? new Date(msg.dateCreated) : new Date(),
//       },
//     },
//     { upsert: true, new: true }
//   );

//   // ── 5. Update CampaignLink → sent ────────────────────────────────────────
//   await CampaignLink.updateOne(
//     { link_token },
//     {
//       $set: {
//         delivery_status: 'sent',
//         status:          'sent',
//         sent_at:         new Date(),
//         failure_reason:  null,
//         updatedAt:       new Date(),
//       },
//     }
//   );

//   job.log(`Sent to whatsapp:${toPhone} — Twilio SID: ${msg.sid}`);
// }

// ─── Failure helper ───────────────────────────────────────────────────────────

async function _markFailed(link_token, errorCode, reason) {
  await CampaignLink.updateOne(
    { link_token },
    {
      $set: {
        delivery_status: 'failed',
        status:          'failed',
        failure_reason:  `[${errorCode}] ${reason}`,
        updatedAt:       new Date(),
      },
      $inc: { retry_count: 1 },
    }
  );
}

// ─── Worker factory ───────────────────────────────────────────────────────────

export async function startCampaignLinkWorker() {

  const worker = new Worker(
    CAMPAIGN_LINK_QUEUE,
    processCampaignLinkJob,
    {
      connection:  bullMQConnection,
      concurrency: 5,  // send up to 5 messages in parallel — tune to Twilio rate limit
      metrics: {
        maxDataPoints: MetricsTime.ONE_WEEK,
      },
    }
  );

  worker.on('completed', job => {
    console.log(`[campaignLinkWorker] ✓ Job ${job.id} completed (fan: ${job.data.fan_id})`);
  });

  worker.on('failed', (job, err) => {
    console.error(`[campaignLinkWorker] ✗ Job ${job?.id} failed (attempt ${job?.attemptsMade}):`, err.message);
  });

  worker.on('error', err => {
    console.error('[campaignLinkWorker] Worker error:', err);
  });

  console.log(`[campaignLinkWorker] Listening on queue "${CAMPAIGN_LINK_QUEUE}" (concurrency: 5)`);
  return worker;
}

// ─── Standalone entrypoint ────────────────────────────────────────────────────
// Allows:  node src/workers/campaignLinkWorker.js

// if (import.meta.url === `file://${process.argv[1]}`) {
//     try {
//         await connectDB();
//         await startCampaignLinkWorker();
//     } catch (err) {
//         console.log("[Form Campaign Worker] Error Starting Worker", err);
//     }
// }

// ─── Standalone entrypoint ────────────────────────────────────────────────────
// Allows:  node src/workers/campaignLinkWorker.js

const __filename = url.fileURLToPath(import.meta.url);

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  // We wrap this in a self-executing async function just to be absolutely 
  // safe with top-level awaits across different Node versions.
  (async () => {
    try {
      await connectDB();
      await startCampaignLinkWorker();
    } catch (err) {
      console.error("[Form Campaign Worker] Error Starting Worker:", err);
    }
  })();
}