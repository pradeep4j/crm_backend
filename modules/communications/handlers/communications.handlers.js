/**
 * workers/handlers/justCallSyncHandler.js
 *
 * Handler logic for JustCall communications sync.
 * Delegated from the shared communicationsSync.worker.js
 */

import {
  syncCallPage,
  syncSmsPage,
  updateSyncCursor,
  setSyncStatus,
} from '../communications.service.js';
import { JustCallAccount, CallLog, SmsLog } from '../communications.model.js';
import { enqueueNormalizationBatches } from '../../../queues/commsNormalization.queue.js';
import { TwilioAccount, TwilioCallLog, TwilioMessageLog } from '../models/twilio.model.js';
import { setTwilioSyncStatus, syncTwilioCallPage, syncTwilioMessagePage, updateTwilioSyncCursor } from '../services/twilio.service.js';

const MAX_PAGES = 200;
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const API_DELAY_MS = 2_100;

// ─── Shared sync logic ────────────────────────────────────────────────────────

async function runCallSync(userId, job, { fromDatetime = null, progressStart = 0, progressEnd = 40 } = {}) {
  const account = await JustCallAccount.findOne({ userId }).lean();
  const numbers = account?.selectedNumbers?.length ? account.selectedNumbers : [null]; // null = no filter
  let totalPages = 0;

  for (const number of numbers) {
    let pageToken = null;
    let pages = 0;

    console.log(`[JustCall Handler] Syncing CALLS for number: ${number || 'all'} — user ${userId}`);

    do {
      const result = await syncCallPage(userId, { pageToken, from_datetime: fromDatetime, numberOverride: number });
      pageToken = result.nextPageToken;
      pages++;
      totalPages++;

      const pct = progressStart + Math.round((totalPages / (MAX_PAGES * numbers.length)) * (progressEnd - progressStart));
      await job.updateProgress(Math.min(progressEnd, pct));

      if (pages >= MAX_PAGES) {
        console.warn(`[JustCall Handler] Hit MAX_PAGES for calls on ${number} — user ${userId}`);
        break;
      }

      if (pageToken !== null) await sleep(API_DELAY_MS); // ← throttle between pages
    } while (pageToken !== null);
  }

  return totalPages;
}

async function runSmsSync(userId, job, { fromDatetime = null, progressStart = 40, progressEnd = 100 } = {}) {
  const account = await JustCallAccount.findOne({ userId }).lean();
  const numbers = account?.selectedNumbers?.length ? account.selectedNumbers : [null]; // null = no filter
  let totalPages = 0;

  for (const number of numbers) {
    // SMS uses page-based pagination — always start at page 1 per number.
    let pageToken = 1;
    let pages     = 0;

    console.log(`[JustCall Handler] Syncing SMS for number: ${number || 'all'} — user ${userId}`);

    do {
      const result = await syncSmsPage(userId, { pageToken, from_datetime: fromDatetime, numberOverride: number });
      pageToken = result.nextPageToken; // next page number, or null if done
      pages++;
      totalPages++;

      console.log(`[JustCall Handler] SMS page ${pages} synced for ${number || 'all'} — hasMore: ${pageToken !== null}`);

      const pct = progressStart + Math.round((totalPages / (MAX_PAGES * numbers.length)) * (progressEnd - progressStart));
      await job.updateProgress(Math.min(progressEnd, pct));

      if (pages >= MAX_PAGES) {
        console.warn(`[JustCall Handler] Hit MAX_PAGES for SMS on ${number} — user ${userId}`);
        break;
      }

      if (pageToken !== null) await sleep(API_DELAY_MS);
    } while (pageToken !== null);
  }

  return totalPages;
}

async function runTwilioCallSync(userId, job, { fromDatetime = null, progressStart = 0, progressEnd = 40 } = {}) {
  const account = await TwilioAccount.findOne({ userId }).lean();
 
  // Sync each selected number independently; null means "fetch all numbers on the account"
  const numbers    = account?.selectedNumbers?.length ? account.selectedNumbers : [null];
  let   totalPages = 0;
 
  for (const number of numbers) {
    let pageUri = null; // null = first page; subsequent iterations use nextPageUri
    let pages   = 0;
 
    console.log(`[Twilio Handler] Syncing CALLS for number: ${number || 'all'} — user ${userId}`);
 
    do {
      const result = await syncTwilioCallPage(userId, {
        pageUri,
        from_datetime:  fromDatetime,
        numberOverride: number,
      });
 
      pageUri = result.nextPageUri; // null when no more pages
      pages++;
      totalPages++;
 
      const pct = progressStart + Math.round(
        (totalPages / (MAX_PAGES * numbers.length)) * (progressEnd - progressStart)
      );
      await job.updateProgress(Math.min(progressEnd, pct));
 
      if (pages >= MAX_PAGES) {
        console.warn(`[Twilio Handler] Hit MAX_PAGES for calls on ${number || 'all'} — user ${userId}`);
        break;
      }
 
      if (pageUri !== null) await sleep(API_DELAY_MS);
    } while (pageUri !== null);
  }
 
  return totalPages;
}
 
// ─── Message sync ─────────────────────────────────────────────────────────────
 
async function runTwilioMessageSync(userId, job, { fromDatetime = null, progressStart = 40, progressEnd = 100 } = {}) {
  const account = await TwilioAccount.findOne({ userId }).lean();
  const numbers    = account?.selectedNumbers?.length ? account.selectedNumbers : [null];
  let   totalPages = 0;
 
  for (const number of numbers) {
    let pageUri = null;
    let pages   = 0;
 
    console.log(`[Twilio Handler] Syncing MESSAGES for number: ${number || 'all'} — user ${userId}`);
 
    do {
      const result = await syncTwilioMessagePage(userId, {
        pageUri,
        from_datetime:  fromDatetime,
        numberOverride: number,
      });
 
      pageUri = result.nextPageUri;
      pages++;
      totalPages++;
 
      console.log(
        `[Twilio Handler] Message page ${pages} synced for ${number || 'all'} — hasMore: ${pageUri !== null}`
      );
 
      const pct = progressStart + Math.round(
        (totalPages / (MAX_PAGES * numbers.length)) * (progressEnd - progressStart)
      );
      await job.updateProgress(Math.min(progressEnd, pct));
 
      if (pages >= MAX_PAGES) {
        console.warn(`[Twilio Handler] Hit MAX_PAGES for messages on ${number || 'all'} — user ${userId}`);
        break;
      }
 
      if (pageUri !== null) await sleep(API_DELAY_MS);
    } while (pageUri !== null);
  }
 
  return totalPages;
}

// ─── Normalization dispatch ───────────────────────────────────────────────────

async function dispatchNormalizationJobs(userId, organizationId, provider, sinceSyncStart) {
  try {
    let callLogIds = [];
    let smsLogIds = [];

    if (provider === 'justcall') {
      // Query for recently synced CallLog records
      const recentCalls = await CallLog.find(
        { userId, createdAt: { $gte: sinceSyncStart } },
        { _id: 1 }
      ).lean();
      callLogIds = recentCalls.map((doc) => doc._id.toString());

      // Query for recently synced SmsLog records
      const recentSms = await SmsLog.find(
        { userId, createdAt: { $gte: sinceSyncStart } },
        { _id: 1 }
      ).lean();
      smsLogIds = recentSms.map((doc) => doc._id.toString());
    } else if (provider === 'twilio') {
      // Query for recently synced Twilio CallLog records
      const recentCalls = await TwilioCallLog.find(
        { userId, createdAt: { $gte: sinceSyncStart } },
        { _id: 1 }
      ).lean();
      callLogIds = recentCalls.map((doc) => doc._id.toString());

      // Query for recently synced Twilio MessageLog records
      const recentSms = await TwilioMessageLog.find(
        { userId, createdAt: { $gte: sinceSyncStart } },
        { _id: 1 }
      ).lean();
      smsLogIds = recentSms.map((doc) => doc._id.toString());
    }

    if (callLogIds.length === 0 && smsLogIds.length === 0) {
      console.log(`[JustCall Handler] No records to normalize — user ${userId}`);
      return;
    }

    const batchCount = await enqueueNormalizationBatches(
      userId,
      organizationId,
      provider,
      callLogIds,
      smsLogIds
    );

    console.log(
      `[JustCall Handler] Dispatched ${batchCount} normalization batch(es) ` +
      `for ${callLogIds.length} calls + ${smsLogIds.length} SMS — user ${userId}`
    );
  } catch (err) {
    console.error(`[JustCall Handler] Failed to dispatch normalization jobs — user ${userId}`, err);
  }
}

// ─── Main Handler Export ──────────────────────────────────────────────────────

/**
 * Main execution function called by the shared communicationsSync worker.
 */
export async function handleJustCallSync(job) {
  const { userId, organizationId } = job.data;

  if (job.name === 'full-sync') {
    await setSyncStatus(userId, 'syncing');
    console.log(`[JustCall Handler] Running full sync for user ${userId} — this may take a while...`);

    // Track sync start time to query for recently synced records
    const syncStartTime = new Date();

    const callPages = await runCallSync(userId, job);
    const smsPages  = await runSmsSync(userId, job);

    console.log("[JustCall Handler] Retrieved call and sms pages");

    const now = new Date().toISOString();
    await updateSyncCursor(userId, { callCursor: now, smsCursor: now });

    console.log(`[JustCall Handler] full-sync complete — user ${userId} | calls: ${callPages} pages | sms: ${smsPages} pages`);

    // Dispatch normalization for all synced records
    await dispatchNormalizationJobs(userId, organizationId, 'justcall', syncStartTime);

    return { callPages, smsPages };
  }

  if (job.name === 'incremental-sync') {
    console.log(`[JustCall Handler] incremental-sync started — user ${userId}`);
    await setSyncStatus(userId, 'syncing');

    // Track sync start time to query for recently synced records
    const syncStartTime = new Date();

    const account = await JustCallAccount.findOne({ userId }).lean();
    if (!account?.isConnected) {
      console.log(`[JustCall Handler] User ${userId} not connected — skipping`);
      return;
    }

    const callFrom = account.callSyncCursor || null;
    const smsFrom  = account.smsSyncCursor  || null;

    const callPages = await runCallSync(userId, job, { fromDatetime: callFrom });
    const smsPages  = await runSmsSync(userId, job, { fromDatetime: smsFrom });

    const now = new Date().toISOString();
    await updateSyncCursor(userId, { callCursor: now, smsCursor: now });

    console.log(`[JustCall Handler] incremental-sync complete — user ${userId}`);

    // Dispatch normalization for recently synced records
    await dispatchNormalizationJobs(userId, organizationId, 'justcall', syncStartTime);

    return { callPages, smsPages };
  }

  throw new Error(`[JustCall Handler] Unknown job name: "${job.name}"`);
}

export async function handleTwilioSync(job) {
  const { userId, organizationId } = job.data;
 
  // ── Full sync ──────────────────────────────────────────────────────────────
  if (job.name === 'full-sync') {
    await setTwilioSyncStatus(userId, 'syncing');
    console.log(`[Twilio Handler] Running full sync for user ${userId} — this may take a while...`);
 
    const syncStartTime = new Date();
 
    const callPages    = await runTwilioCallSync(userId, job);
    const messagePages = await runTwilioMessageSync(userId, job);
 
    const now = new Date().toISOString();
    await updateTwilioSyncCursor(userId, { callCursor: now, messageCursor: now });
    await setTwilioSyncStatus(userId, 'idle');
 
    console.log(
      `[Twilio Handler] full-sync complete — user ${userId} | ` +
      `calls: ${callPages} pages | messages: ${messagePages} pages`
    );
 
    await dispatchNormalizationJobs(userId, organizationId, 'twilio', syncStartTime);
 
    return { callPages, messagePages };
  }
 
  // ── Incremental sync ───────────────────────────────────────────────────────
  if (job.name === 'incremental-sync') {
    console.log(`[Twilio Handler] incremental-sync started — user ${userId}`);
    await setTwilioSyncStatus(userId, 'syncing');
 
    const syncStartTime = new Date();
 
    const account = await TwilioAccount.findOne({ userId }).lean();
    if (!account?.isConnected) {
      console.log(`[Twilio Handler] User ${userId} not connected — skipping`);
      await setTwilioSyncStatus(userId, 'idle');
      return;
    }
 
    // Use stored cursors as the from_datetime filter; null = no filter (safety fallback)
    const callFrom    = account.callSyncCursor    || null;
    const messageFrom = account.messageSyncCursor || null;
 
    const callPages    = await runCallSync(userId, job, { fromDatetime: callFrom });
    const messagePages = await runMessageSync(userId, job, { fromDatetime: messageFrom });
 
    const now = new Date().toISOString();
    await updateTwilioSyncCursor(userId, { callCursor: now, messageCursor: now });
    await setTwilioSyncStatus(userId, 'idle');
 
    console.log(`[Twilio Handler] incremental-sync complete — user ${userId}`);
 
    await dispatchNormalizationJobs(userId, organizationId, 'twilio', syncStartTime);
 
    return { callPages, messagePages };
  }
 
  throw new Error(`[Twilio Handler] Unknown job name: "${job.name}"`);
}