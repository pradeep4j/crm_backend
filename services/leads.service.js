import { FanProfile } from "../models/fanProfile.js";

export async function findOrCreateFanProfile({ organizerId, email }) {
  const normalizedEmail = email?.toLowerCase().trim();

  if (!normalizedEmail) return null;

  // 🔍 Try finding existing fan (primary OR secondary emails)
  let fan = await FanProfile.findOne({
    organizerId,
    deletedAt: null,
    $or: [
      { email: normalizedEmail },
      { emails: normalizedEmail }
    ]
  });

  if (!fan) {
    // 🆕 Create new fan
    fan = await FanProfile.create({
      organizerId,
      email: normalizedEmail,
      emails: [normalizedEmail],
      source: 'manual', // or 'email' if you want to extend enum
      status: 'new_lead',
      consent: {
        emailOptIn: true,
        consentedAt: new Date()
      }
    });

  } else {
    // 🔄 Update existing fan

    // Add to emails array if not present
    if (!fan.emails?.includes(normalizedEmail)) {
      fan.emails.push(normalizedEmail);
    }

    // Optional: upgrade status if needed
    if (fan.status === 'new_lead') {
      fan.status = 'contacted';
    }

    fan.lastSyncedAt = new Date();

    await fan.save();
  }

  return fan;
}