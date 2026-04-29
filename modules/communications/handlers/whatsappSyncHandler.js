import { TwilioAccount } from '../models/twilio.model.js';
import { WhatsAppMessage, WhatsappSyncState } from '../models/whatsapp.model.js';
import { buildTwilioClient } from '../controllers/whatsapp.controller.js';

const PAGE_SIZE = 100;

/**
 * Handles the background extraction of WhatsApp logs from Twilio.
 */
export async function handleTwilioWhatsappSync(job) {
  const { userId, organizationId, ourNumber, lastSyncedAt } = job.data;
  
  try {
    const account = await TwilioAccount.findOne({ userId, isConnected: true }).lean();
    if (!account) throw new Error('Twilio integration not connected.');

    const client = buildTwilioClient(account);
    const twilioFormattedNumber = `whatsapp:${ourNumber}`;

    // Prepare query parameters
    const params = { 
      pageSize: PAGE_SIZE,
      to: twilioFormattedNumber // Filter inbound messages to this number
    };

    // If we have a cursor, only fetch new messages
    if (lastSyncedAt) {
      params.dateSentAfter = new Date(lastSyncedAt).toISOString();
    }

    let nextPageUrl = null;
    let totalSynced = 0;
    
    // We fetch in pages to handle large backlogs without blowing up memory
    do {
      let pageData;
      if (nextPageUrl) {
        const response = await client.request({ method: 'GET', uri: nextPageUrl });
        pageData = {
            instances: response.body?.messages || [],
            nextPageUrl: response.body?.next_page_uri || null
        };
      } else {
        const listResponse = await client.messages.page(params);
        pageData = {
            instances: listResponse.instances || [],
            nextPageUrl: listResponse.nextPageUrl || null
        };
      }

      const messages = pageData.instances;
      nextPageUrl = pageData.nextPageUrl;

      if (messages.length > 0) {
        // Prepare bulk operations for the Dual-Layer Source of Truth
        const ops = messages.map((m) => {
            const isOutbound = m.direction.includes('outbound');
            const contactNumber = isOutbound ? m.to.replace('whatsapp:', '') : m.from.replace('whatsapp:', '');

            return {
                updateOne: {
                    filter: { organizationId, providerSid: m.sid },
                    update: {
                        $set: {
                            organizationId,
                            provider: 'twilio',
                            providerSid: m.sid,
                            fromNumber: m.from.replace('whatsapp:', ''),
                            toNumber: m.to.replace('whatsapp:', ''),
                            ourNumber,
                            contactNumber,
                            direction: isOutbound ? 'outbound' : 'inbound',
                            status: m.status,
                            body: m.body,
                            mediaUrls: [], // Extract if media exists via separate API call later if needed
                            sentAt: m.dateSent ? new Date(m.dateSent) : new Date(m.dateCreated),
                        }
                    },
                    upsert: true // Drops it in if new, updates if it already exists
                }
            };
        });

        // Execute bulk insert
        await WhatsAppMessage.bulkWrite(ops, { ordered: false });
        totalSynced += messages.length;
      }
    } while (nextPageUrl);

    // ✅ SUCCESS: Update the sync state cursor to now
    await WhatsappSyncState.findOneAndUpdate(
      { organizationId, ourNumber },
      { 
        $set: { 
          lastSyncedAt: new Date(), 
          syncStatus: 'idle', 
          syncError: null 
        } 
      }
    );

    return { success: true, totalSynced, ourNumber };

  } catch (error) {
    // ❌ FAILED: Unlock the state but record the error, do NOT update lastSyncedAt
    await WhatsappSyncState.findOneAndUpdate(
      { organizationId, ourNumber },
      { 
        $set: { 
          syncStatus: 'failed', 
          syncError: error.message 
        } 
      }
    );
    throw error; // Re-throw so BullMQ registers the failure and triggers retries
  }
}