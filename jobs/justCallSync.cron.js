/**
 * workers/justCallSync.cron.js
 *
 * Runs on a schedule and enqueues incremental-sync jobs for every
 * connected JustCall account.
 *
 * Import this once in your app bootstrap (or run as a standalone process):
 *   import './workers/justCallSync.cron.js';
 *
 * Uses node-cron. Install: npm i node-cron
 */

import cron from 'node-cron';
import { JustCallAccount } from '../modules/communications/communications.model.js';
import { justCallSyncQueue } from '../queues/justCallSync.queue.js';

/**
 * Every 15 minutes: enqueue an incremental-sync job for every active account.
 * Adjust the cron expression to your preferred cadence:
 *   '*/15 * * * *'  — every 15 min
 *   '0 * * * *'     — every hour
 *   '0 */2 * * *'   — every 2 hours
 */
cron.schedule('*/15 * * * *', async () => {
  console.log('[JustCall Cron] Enqueuing incremental-sync jobs...');

  try {
    const accounts = await JustCallAccount.find(
      { isConnected: true, syncStatus: { $ne: 'syncing' } },
      { userId: 1, organizationId: 1 }
    ).lean();

    if (accounts.length === 0) {
      console.log('[JustCall Cron] No active accounts to sync.');
      return;
    }

    const jobs = accounts.map((acc) =>
      justCallSyncQueue.add(
        'incremental-sync',
        { userId: acc.userId.toString(), organizationId: acc.organizationId.toString() },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 10_000 },
          // Deduplicate: don't stack up jobs if the previous one is still running
          jobId: `inc-sync-${acc.userId}`,
        }
      )
    );

    await Promise.allSettled(jobs);
    console.log(`[JustCall Cron] Enqueued ${accounts.length} incremental-sync job(s).`);
  } catch (err) {
    console.error('[JustCall Cron] Failed to enqueue sync jobs:', err);
  }
});

console.log('[JustCall Cron] Scheduler active — incremental sync every 15 minutes.');
