import { FanProfile } from "../models/fanProfile.js";
import { PlatformAccount } from "../models/platformAccountModel.js";
import { CRM_EVENT_TYPES } from "../types/crmEvents.types.js";
import { decrypt } from "../utils/crypto.js";

// Notice the new 'session' parameter
export const handleCRMEvent = async (event, session) => {
  const { type, payload } = event;

  switch (type) {

    case CRM_EVENT_TYPES.ORDER_CONFIRMED:
      await FanProfile.updateOne(
        { organizerId: payload.organizerId, userId: payload.userId },
        {
          $inc: {
            "metrics.totalSpent": payload.amount,
            "metrics.totalOrders": 1,
          },
          $max: {
            "metrics.lastPurchaseAt": payload.confirmedAt,
          },
          // $setOnInsert ONLY runs if this is a brand new fan profile
          $setOnInsert: {
            email: payload.email,
            phone: payload.phone,
            displayName: payload.displayName,
            source: 'ticket_purchase',
            "consent.emailOptIn": true // Defaulting to true on purchase is standard, adjust if needed
          }
        },
        { upsert: true, session }
      );
      break;

    case CRM_EVENT_TYPES.ORDER_REFUNDED:
      await FanProfile.updateOne(
        { organizerId: payload.organizerId, userId: payload.userId },
        {
          $inc: {
            "metrics.totalSpent": -payload.amount,
            "metrics.totalOrders": -1,
          },
        },
        { session }
      );
      break;

    case CRM_EVENT_TYPES.TICKET_SCANNED:
      await FanProfile.updateOne(
        { organizerId: payload.organizerId, userId: payload.userId },
        {
          $inc: { "metrics.totalEventsAttended": 1 },
          $max: {
            "metrics.lastEventAttendedAt": payload.scannedAt,
          },
        },
        { session }
      );
      break;

    case CRM_EVENT_TYPES.USER_PROFILE_UPDATED:
      await FanProfile.updateMany(
        { userId: payload.userId },
        {
          $set: {
            email: payload.email,
            phone: payload.phone,
            displayName: payload.displayName,
            dob: payload.dob,
            "location.city": payload.city,
            lastSyncedAt: new Date()
          }
        },
        { session }
      );
      break;

    case CRM_EVENT_TYPES.TAG_ADDED:
      await FanProfile.updateOne(
        { organizerId: payload.organizerId, userId: payload.userId },
        { $addToSet: { tags: { $each: payload.tags } } }, // Prevents duplicate tags
        { session }
      );
      break;

    case CRM_EVENT_TYPES.TAG_REMOVED:
      await FanProfile.updateOne(
        { organizerId: payload.organizerId, userId: payload.userId },
        { $pullAll: { tags: payload.tags } },
        { session }
      );
      break;

    case CRM_EVENT_TYPES.CONSENT_UPDATED:
      await FanProfile.updateOne(
        { organizerId: payload.organizerId, userId: payload.userId },
        {
          $set: {
            "consent.emailOptIn": payload.emailOptIn,
            "consent.smsOptIn": payload.smsOptIn,
            "consent.consentedAt": new Date()
          }
        },
        { session }
      );
      break;

    case CRM_EVENT_TYPES.CART_ABANDONED:
      await FanProfile.updateOne(
        { organizerId: payload.organizerId, email: payload.email },
        {
          $addToSet: { tags: "Cart Abandoned" },
          $setOnInsert: {
            email: payload.email,
            displayName: payload.displayName,
            source: 'manual', 
            "consent.emailOptIn": true
          }
        },
        { upsert: true, session }
      );
      break;

    case CRM_EVENT_TYPES.TICKET_UNSCANNED:
      // Reverses a scan if staff made a mistake
      await FanProfile.updateOne(
        { organizerId: payload.organizerId, userId: payload.userId },
        {
          $inc: { "metrics.totalEventsAttended": -1 }
        },
        { session }
      );
      break;

    // ===== MARKETING OPERATIONS =====

    case CRM_EVENT_TYPES.EMAIL_BOUNCED:
      await FanProfile.updateOne(
        { organizerId: payload.organizerId, email: payload.email },
        {
          $set: { "consent.emailOptIn": false },
          $addToSet: { tags: "Invalid Email" }
        },
        { session }
      );
      break;

    case CRM_EVENT_TYPES.EMAIL_OPENED:
      await FanProfile.updateOne(
        { organizerId: payload.organizerId, email: payload.email },
        {
          $inc: { "metrics.engagementScore": 2 }
        },
        { session }
      );
      break;

    // Note: recalc methods don't strictly need the transaction session passed to them 
    // because recalculating is inherently idempotent (running it twice yields the same result).
    case CRM_EVENT_TYPES.RECALCULATE_RFM:
      await FanProfile.recalcRFM(payload.organizerId);
      break;

    case CRM_EVENT_TYPES.RECALCULATE_METRICS:
      await FanProfile.recalcMetrics(payload.fanProfileId);
      break;

    case CRM_EVENT_TYPES.FACEBOOK_LEAD_RECEIVED: {
      const { leadgen_id, page_id } = payload;
 
      // 1. Look up which CRM workspace owns this page
      const account = await PlatformAccount.findOne({
        platform: "facebook",
        platformAccountId: page_id,
        status: "active"
      }).session(session);

      const accessToken = decrypt(account.accessToken); // your decrypt util
      if (!accessToken) {
        console.warn(`[FACEBOOK_LEAD_RECEIVED] No page found for page_id: ${page_id}. Was the page connected?`);
        return;
      }
 
      // 2. Fetch full lead data from Graph API
      const response = await fetch(
        `https://graph.facebook.com/v25.0/${leadgen_id}?access_token=${accessToken}`
      );
      const lead = await response.json();
 
      if (lead.error) {
        throw new Error(`Graph API error for leadgen_id ${leadgen_id}: ${lead.error.message}`);
      }
 
      // 3. Map to fanProfile shape
      const fanProfileData = mapLeadToFanProfile(lead, account.userId);
 
      // 4. Upsert — deduplicate on leadId so retries are safe
      await FanProfile.updateOne(
        { leadId: fanProfileData.leadId },
        {
          $setOnInsert: fanProfileData,
        },
        { upsert: true, session }
      );
 
      console.log(`[FACEBOOK_LEAD_RECEIVED] Saved lead ${leadgen_id} for user ${account.userId}`);
      break;
    }

    default:
      console.log("Unhandled CRM event:", type);
  }
};