import { FanProfile } from '../../models/fanProfile.js';
import { upsertFanProfile } from './upsertFanProfile.js';

/**
 * Called when a ticket is scanned / attendance is recorded for an event.
 *
 * Guarantees:
 *  - FanProfile exists before any metric update (via upsertFanProfile).
 *  - Metrics are updated atomically — safe under concurrent scans.
 *  - Idempotent per ticketId — scanning the same ticket twice will NOT
 *    double-count attendance (uses a Set-style guard on attendedEventIds).
 *  - lastEventAttendedAt only moves forward via $max — safe for
 *    out-of-order or replayed check-in events.
 *
 * @param {Object}          params
 * @param {string|ObjectId} params.organizerId  – Organizer's User _id
 * @param {string|ObjectId} params.userId       – Fan's User _id
 * @param {string|ObjectId} params.eventId      – The event being attended
 * @param {string|ObjectId} params.ticketId     – The specific ticket scanned (idempotency key)
 * @param {Date}            [params.attendedAt] – Defaults to now
 *
 * @returns {{ profile: FanProfile, created: boolean, alreadyCounted: boolean }}
 */
export async function updateFanProfileOnCheckIn({
  organizerId,
  userId,
  eventId,
  ticketId,
  attendedAt = new Date(),
}) {
  if (!organizerId) throw new Error('updateFanProfileOnCheckIn: organizerId is required');
  if (!userId)      throw new Error('updateFanProfileOnCheckIn: userId is required');
  if (!eventId)     throw new Error('updateFanProfileOnCheckIn: eventId is required');
  if (!ticketId)    throw new Error('updateFanProfileOnCheckIn: ticketId is required');

  // ------------------------------------------------------------------
  // 1. Ensure the FanProfile exists.
  //    source = 'ticket_purchase' since check-in implies a prior purchase.
  //    Only applied on first creation — upsertFanProfile never overwrites.
  // ------------------------------------------------------------------
  const { created } = await upsertFanProfile({
    organizerId,
    userId,
    source: 'ticket_purchase',
  });

  // ------------------------------------------------------------------
  // 2. Idempotency guard — attempt to add ticketId to the scanned set.
  //
  //    We use a filter that EXCLUDES documents already containing this
  //    ticketId. If the ticket was already scanned, findOneAndUpdate
  //    returns null (no document matched), and we skip the $inc.
  //
  //    attendedTicketIds is a lightweight Set field (array of ObjectIds /
  //    strings) stored on FanProfile for exactly this purpose.
  //    Add to your schema if not already present:
  //
  //      attendedTicketIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Ticket' }]
  // ------------------------------------------------------------------
  const profile = await FanProfile.findOneAndUpdate(
    {
      organizerId,
      userId,
      isDeleted: false,
      attendedTicketIds: { $ne: ticketId }, // only match if NOT already scanned
    },
    {
      $inc: {
        'metrics.totalEventsAttended': 1,
      },
      $max: {
        'metrics.lastEventAttendedAt': attendedAt,
      },
      $addToSet: {
        attendedTicketIds: ticketId, // prevent future double-counts
      },
    },
    { new: true }
  );

  // ------------------------------------------------------------------
  // 3. If profile is null the ticket was already counted — fetch the
  //    current document so the caller always gets a usable profile back.
  // ------------------------------------------------------------------
  if (!profile) {
    const existing = await FanProfile.findOne({ organizerId, userId, isDeleted: false });
    return { profile: existing, created: false, alreadyCounted: true };
  }

  return { profile, created, alreadyCounted: false };
}