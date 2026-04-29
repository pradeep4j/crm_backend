import { FanProfile } from '../../models/fanProfile.js';
import { User } from '../../models/userModel.js';

/**
 * Upsert a FanProfile for a given organizer/user pair.
 *
 * - If no profile exists → create one, snapshot identity from User, set source.
 * - If a profile already exists → refresh the identity snapshot (email, phone,
 *   displayName, city, country) but never overwrite source (first-touch wins).
 * - Handles the race condition between a findOne + create via the unique index
 *   and a retry on duplicate-key error, so it is safe to call concurrently.
 *
 * @param {Object}  params
 * @param {string|ObjectId} params.organizerId  – The organizer's User _id
 * @param {string|ObjectId} params.userId       – The fan's User _id
 * @param {string}          params.source       – One of the FanProfile source enum values
 *
 * @returns {{ profile: FanProfile, created: boolean }}
 */
export async function upsertFanProfile({ organizerId, userId, source }) {
  if (!organizerId) throw new Error('upsertFanProfile: organizerId is required');
  if (!userId)     throw new Error('upsertFanProfile: userId is required');
  if (!source)     throw new Error('upsertFanProfile: source is required');

  // ------------------------------------------------------------------
  // 1. Fetch the User document so we can snapshot identity fields.
  //    Select only the fields we actually need to keep the query light.
  // ------------------------------------------------------------------
  const user = await User.findById(userId)
    .select('email phone displayName city country')
    .lean();

  if (!user) throw new Error(`upsertFanProfile: User ${userId} not found`);

  const identitySnapshot = {
    email:       user.email       ?? undefined,
    phone:       user.phone       ?? undefined,
    displayName: user.displayName ?? undefined,
    city:        user.city        ?? undefined,
    country:     user.country     ?? undefined,
  };

  // ------------------------------------------------------------------
  // 2. Attempt a findOneAndUpdate with upsert.
  //
  //    $setOnInsert  → only written when the document is NEW (created=true path)
  //    $set          → always refreshes the identity snapshot
  //
  //    Using rawResult:true so we can detect whether Mongoose created or
  //    updated the document (result.lastErrorObject.updatedExisting).
  // ------------------------------------------------------------------
  const filter = { organizerId, userId };

  const update = {
    // Refresh identity every time so the CRM stays in sync with User changes.
    $set: identitySnapshot,

    // Only set source and consent defaults on first creation.
    $setOnInsert: {
      organizerId,
      userId,
      source,
      isDeleted: false,
      consent: {
        emailOptIn: true,
        smsOptIn:   false,
      },
      metrics: {
        totalSpent:          0,
        totalOrders:         0,
        totalEventsAttended: 0,
        engagementScore:     0,
        churnRisk:           0,
        lifetimeValue:       0,
      },
    },
  };

  const options = {
    upsert:    true,
    new:       true,   // return the document after update
    rawResult: true,   // gives us lastErrorObject.updatedExisting
  };

  try {
    const result = await FanProfile.findOneAndUpdate(filter, update, options);

    const created = !result.lastErrorObject?.updatedExisting;
    return { profile: result.value, created };

  } catch (err) {
    // ------------------------------------------------------------------
    // 3. Guard against a rare race condition:
    //    Two concurrent calls can both pass the findOneAndUpdate and race
    //    to insert. The second will hit the unique index and throw a
    //    duplicate-key error (code 11000). In that case, simply fetch the
    //    document that won the race.
    // ------------------------------------------------------------------
    if (err.code === 11000) {
      const profile = await FanProfile.findOne(filter);
      return { profile, created: false };
    }

    throw err;
  }
}