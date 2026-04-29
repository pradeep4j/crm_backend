import mongoose from 'mongoose';
import { FanProfile } from '../../models/fanProfile.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Cache TTL in milliseconds. Overview KPIs are expensive — serve from
 *  cache and recompute at most once per window.                          */
const CACHE_TTL_MS = 60_000; // 60 seconds

/** In-memory cache: Map<organizerId, { data, expiresAt }> */
const overviewCache = new Map();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function baseMatch(organizerId) {
  return {
    organizerId: new mongoose.Types.ObjectId(organizerId),
    isDeleted: false,
  };
}

function startOfCurrentMonth() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function fromCache(organizerId) {
  const entry = overviewCache.get(organizerId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    overviewCache.delete(organizerId);
    return null;
  }
  return entry.data;
}

function toCache(organizerId, data) {
  overviewCache.set(organizerId, {
    data,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

// ---------------------------------------------------------------------------
// Overview Aggregation
// ---------------------------------------------------------------------------

/**
 * Returns CRM overview KPIs for a given organizer.
 *
 * Enterprise practices:
 *  - Single aggregation pipeline — one DB round-trip for all 5 metrics.
 *  - $facet runs each metric bucket in parallel inside MongoDB.
 *  - All stages operate on indexed fields only (organizerId, isDeleted,
 *    createdAt, consent.emailOptIn, metrics.totalSpent).
 *  - In-memory TTL cache (60 s) prevents re-running the pipeline on
 *    every dashboard poll. Invalidated explicitly on writes if needed.
 *  - Returns sensible zero-defaults so the UI never receives null/undefined.
 *
 * @param {string|ObjectId} organizerId
 * @param {object}          [opts]
 * @param {boolean}         [opts.bustCache=false]  Force a fresh aggregation
 *
 * @returns {Promise<OverviewResult>}
 */
export async function getFanOverview(organizerId, { bustCache = false } = {}) {
  if (!organizerId) throw new Error('getFanOverview: organizerId is required');

  // --- Cache check ---
  if (!bustCache) {
    const cached = fromCache(String(organizerId));
    if (cached) return { ...cached, cachedAt: overviewCache.get(String(organizerId))?.expiresAt - CACHE_TTL_MS };
  }

  const match     = baseMatch(organizerId);
  const monthStart = startOfCurrentMonth();

  // ---------------------------------------------------------------------------
  // Single pipeline with $facet — MongoDB runs each facet branch in parallel.
  //
  // Branches:
  //   totals      → total contacts + total revenue + avg spend  (one $group)
  //   newThisMonth → count of profiles created since month start
  //   emailOptIn  → count of email-opted-in profiles
  // ---------------------------------------------------------------------------
  const [result] = await FanProfile.aggregate([
    // Stage 1: tenant + soft-delete filter — uses compound index
    { $match: match },

    // Stage 2: parallel facets
    {
      $facet: {

        // --- Branch A: core numeric KPIs ---
        totals: [
          {
            $group: {
              _id:          null,
              totalContacts: { $sum: 1 },
              totalRevenue:  { $sum: '$metrics.totalSpent' },
              // avgSpend computed here avoids a second pass
              avgSpend:      { $avg: '$metrics.totalSpent' },
            },
          },
        ],

        // --- Branch B: new contacts this month ---
        newThisMonth: [
          { $match: { createdAt: { $gte: monthStart } } },
          { $count: 'count' },
        ],

        // --- Branch C: email opt-in count ---
        emailOptIn: [
          { $match: { 'consent.emailOptIn': true } },
          { $count: 'count' },
        ],

      },
    },
  ]);

  // ---------------------------------------------------------------------------
  // Normalise — $facet returns arrays; unwrap with zero-fallbacks so the
  // response shape is always stable regardless of empty collections.
  // ---------------------------------------------------------------------------
  const totals       = result.totals[0]       ?? {};
  const newMonth     = result.newThisMonth[0] ?? {};
  const emailOptIns  = result.emailOptIn[0]   ?? {};

  const data = {
    totalContacts:       totals.totalContacts       ?? 0,
    newContactsThisMonth: newMonth.count            ?? 0,
    totalRevenue:        round2(totals.totalRevenue ?? 0),
    averageSpendPerFan:  round2(totals.avgSpend     ?? 0),
    totalEmailOptIns:    emailOptIns.count          ?? 0,
    // Surface the month window so the client can label it correctly
    periodStart:         monthStart.toISOString(),
  };

  toCache(String(organizerId), data);

  return data;
}

/**
 * Explicitly invalidate the overview cache for an organizer.
 * Call this after any write that affects overview metrics
 * (e.g. after a fan is deleted or consent is toggled) if real-time
 * accuracy matters more than latency in that flow.
 */
export function invalidateOverviewCache(organizerId) {
  overviewCache.delete(String(organizerId));
}

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

function round2(n) {
  return Math.round(n * 100) / 100;
}