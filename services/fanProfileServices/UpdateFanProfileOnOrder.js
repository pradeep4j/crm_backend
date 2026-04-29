import { FanProfile } from '../../models/fanProfile.js';
import { upsertFanProfile } from './upsertFanProfile.js';

/**
 * Called after an Order is successfully completed.
 *
 * Guarantees:
 *  - FanProfile exists before any metric update (via upsertFanProfile).
 *  - Metrics are updated atomically — no race conditions on concurrent orders.
 *  - Soft-deleted profiles are excluded (isDeleted: false guard).
 *  - Never overwrites lastPurchaseAt with an older date.
 *
 * @param {Object}          params
 * @param {string|ObjectId} params.organizerId   – Organizer's User _id
 * @param {string|ObjectId} params.userId        – Fan's User _id
 * @param {number}          params.amount        – Order total (e.g. 49.99)
 * @param {Date}            [params.purchasedAt] – Defaults to now
 *
 * @returns {{ profile: FanProfile, created: boolean }}
 */
export async function updateFanProfileOnOrder({
  organizerId,
  userId,
  amount,
  purchasedAt = new Date(),
}) {
  if (!organizerId) throw new Error('updateFanProfileOnOrder: organizerId is required');
  if (!userId)      throw new Error('updateFanProfileOnOrder: userId is required');
  if (amount == null || isNaN(amount) || amount < 0)
    throw new Error('updateFanProfileOnOrder: amount must be a non-negative number');

  // ------------------------------------------------------------------
  // 1. Ensure the FanProfile exists (idempotent, race-safe).
  //    source = 'ticket_purchase' — only applied on first creation.
  // ------------------------------------------------------------------
  const { created } = await upsertFanProfile({
    organizerId,
    userId,
    source: 'ticket_purchase',
  });

  // ------------------------------------------------------------------
  // 2. Atomically increment spend + order count, and update the
  //    lastPurchaseAt timestamp only if this order is more recent.
  //
  //    $inc  → thread-safe counter increments
  //    $max  → only moves lastPurchaseAt forward (safe for out-of-order
  //            events, e.g. delayed webhooks or backfills)
  // ------------------------------------------------------------------
  const profile = await FanProfile.findOneAndUpdate(
    { organizerId, userId, isDeleted: false },
    {
      $inc: {
        'metrics.totalSpent':  amount,
        'metrics.totalOrders': 1,
      },
      $max: {
        'metrics.lastPurchaseAt': purchasedAt,
      },
    },
    { new: true }
  );

  if (!profile) {
    // Should never happen after upsertFanProfile succeeded, but guard anyway.
    throw new Error(
      `updateFanProfileOnOrder: FanProfile not found after upsert for userId=${userId}`
    );
  }

  return { profile, created };
}