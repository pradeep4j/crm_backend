import mongoose from 'mongoose';
import { FanProfile } from '../../../models/fanProfile.js'; // Adjust path

export async function getAudienceCount(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'] || req.user.organizationId;
    const { campaignType, location, eventsAttended, vipPurchase, recurringUsers } = req.query;

    // 1. Base Match: Ensure they belong to the org and aren't deleted
    const matchStage = { 
      organizationId: new mongoose.Types.ObjectId(organizationId),
      deletedAt: null 
    };

    // 2. Campaign Type Filters (Contactability & Consent)
    if (campaignType === 'email') {
      matchStage.email = { $exists: true, $gt: "" };
      matchStage['consent.emailOptIn'] = true;
    } else if (campaignType === 'sms' || campaignType === 'whatsapp') {
      matchStage.phone = { $exists: true, $gt: "" };
      if (campaignType === 'sms') {
        matchStage['consent.smsOptIn'] = true;
      }
    }

    // 3. Dropdown Filters
    if (location) {
      // Case-insensitive match against the city
      matchStage['location.city'] = new RegExp(location, 'i');
    }

    if (eventsAttended === 'true') {
      // Matches the root boolean field in your schema
      matchStage.hasAttended = true; 
    }

    if (vipPurchase === 'true') {
      // Matches the root boolean field in your schema
      matchStage.vip = true;
    }

    if (recurringUsers === 'true') {
      // Using the precomputed metrics from your schema
      matchStage['metrics.totalOrders'] = { $gte: 2 };
    }

    // 4. Execute a fast count document query
    const count = await FanProfile.countDocuments(matchStage);

    return res.status(200).json({ count });
  } catch (error) {
    console.error('[Audience] Count error:', error);
    return res.status(500).json({ message: 'Failed to fetch audience count' });
  }
}