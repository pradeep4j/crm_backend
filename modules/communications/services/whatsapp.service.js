import { WhatsappSyncState } from '../models/whatsapp.model.js';
import { whatsappManualSyncQueue } from '../../../queues/communicationsSync.queue.js';

export async function triggerManualWhatsappSync(userId, organizationId, ourNumber) {
  // 1. Fetch or initialize the sync state for this specific number
  const syncState = await WhatsappSyncState.findOneAndUpdate(
    { organizationId, ourNumber },
    { $set: { syncStatus: 'syncing', syncError: null } },
    { upsert: true, new: true }
  );

  // 2. Enqueue the job, passing the necessary context
  // We use your established pattern of passing provider: 'twilio' in the job data
  await whatsappManualSyncQueue.add(
    'whatsapp-manual-sync',
    {
      provider: 'twilio',
      channel: 'whatsapp',
      userId: userId.toString(),
      organizationId: organizationId.toString(),
      ourNumber: ourNumber,
      lastSyncedAt: syncState.lastSyncedAt, // The cursor
    },
    { 
      attempts: 3, 
      backoff: { type: 'exponential', delay: 5000 } 
    }
  );

  return { 
    message: 'Sync queued successfully.', 
    ourNumber, 
    status: 'syncing' 
  };
}