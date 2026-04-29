/**
 * dashboard.service.js
 *
 * Read-only analytics aggregations for the CRM dashboard.
 * All queries are scoped by organizationId for multi-tenant isolation.
 * No events are published and Redis is never modified here.
 *
 * Relies on:
 *   - FanProfile collection  (mongoose model)
 *   - Ticket collection      (mongoose model)
 *
 * Filters (all optional):
 *   filters.tags       - string[]   filter fans by tag membership
 *   filters.dateRange  - { from?, to? }  Date objects; applied to createdAt on FanProfile
 *                                        and createdAt on Ticket
 *   filters.location   - string     case-insensitive city match on FanProfile.location.city
 */

import { FanProfile } from '../../models/fanProfile.js';
import { Ticket } from '../../models/ticketModel.js';
import { TixmojoPhpTickets } from '../../models/TixmojoPhpTickets.model.js';
import mongoose from 'mongoose';

const PAYMENT_STATUS_PAID    = 1;
const SCAN_STATUS_CHECKED_IN = 1;
const INACTIVITY_THRESHOLD_DAYS = 90;
const NEW_FAN_WINDOW_DAYS    = 30;
const TOP_SPENDER_LIMIT      = 10;
const HIGH_SPENDER_PERCENTILE = 0.9; // top 10%

// ─── Helpers ──────────────────────────────────────────────────────────────────

const daysAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
};

const toObjectId = (id) => new mongoose.Types.ObjectId(id);

/**
 * Builds the base $match stage for FanProfile queries.
 * Always scopes to organizationId; conditionally applies tag, date, and location filters.
 */
const buildFanMatch = (oid, filters = {}) => {
  const match = { organizationId: oid };

  if (filters.tags?.length) {
    match.tags = { $in: filters.tags };
  }

  if (filters.dateRange) {
    match.createdAt = {};
    if (filters.dateRange.from) match.createdAt.$gte = filters.dateRange.from;
    if (filters.dateRange.to)   match.createdAt.$lte = filters.dateRange.to;
  }

  if (filters.location) {
    // Case-insensitive prefix match — works without a collation index
    match['location.city'] = { $regex: new RegExp(`^${filters.location}$`, 'i') };
  }

  return match;
};

/**
 * Builds the base $match stage for Ticket queries.
 * Applies date filter to ticket createdAt; tags/location are fan-level and not on tickets.
 *
 * NOTE: If tag or location filters are active, tickets must be pre-joined to fans.
 * For now these filters only narrow ticket date ranges — fan-level filtering happens
 * independently on FanProfile queries in the same endpoint.
 */
const buildTicketMatch = (oid, filters = {}, extraMatch = {}) => {
  const match = { organizationId: oid, ...extraMatch };

  if (filters.dateRange) {
    match.createdAt = {};
    if (filters.dateRange.from) match.createdAt.$gte = filters.dateRange.from;
    if (filters.dateRange.to)   match.createdAt.$lte = filters.dateRange.to;
  }

  return match;
};

function buildLegacyTicketMatch(organizationId, filters = {}) {
  const match = {
    organizationId,
    // Only count bookings that have at least one active (non-refunded) ticket
    "tickets.status": 1,
  };
 
  if (filters.dateRange) {
    match.date = {};
    if (filters.dateRange.from) match.date.$gte = new Date(filters.dateRange.from);
    if (filters.dateRange.to)   match.date.$lte = new Date(filters.dateRange.to);
  }
 
  if (filters.eventId)   match["event.id"]   = Number(filters.eventId);
  if (filters.eventName) match["event.name"] = { $regex: filters.eventName, $options: "i" };
 
  return match;
}

const ACTIVE_REVENUE_EXPR = {
  $multiply: [
    "$amount.total",
    {
      $cond: [
        { $eq: [{ $size: "$tickets" }, 0] },
        0,
        {
          $divide: [
            {
              $size: {
                $filter: {
                  input: "$tickets",
                  cond:  { $eq: ["$$this.status", 1] },
                },
              },
            },
            { $size: "$tickets" },
          ],
        },
      ],
    },
  ],
};

// ─── 1. Audience Overview ─────────────────────────────────────────────────────

/**
 * Returns aggregated demographics for the organizer's fan base.
 * Only exposes counts and distributions — no PII is included.
 */
export const fetchAudienceOverview = async (organizationId, filters = {}) => {
  const oid = toObjectId(organizationId);
  const thirtyDaysAgo = daysAgo(NEW_FAN_WINDOW_DAYS);
  const fanMatch = buildFanMatch(oid, filters);

  const [summary] = await FanProfile.aggregate([
    { $match: fanMatch },
    {
      $facet: {
        totalFans: [{ $count: 'count' }],

        newFans: [
          // If a dateRange filter is active, "new fans" is relative to that window.
          // Otherwise fall back to the rolling 30-day default.
          {
            $match: filters.dateRange
              ? {} // already constrained by fanMatch.createdAt above
              : { createdAt: { $gte: thirtyDaysAgo } },
          },
          { $count: 'count' },
        ],

        acquisitionSources: [
          { $group: { _id: '$acquisitionSource', count: { $sum: 1 } } },
          { $project: { _id: 0, source: '$_id', count: 1 } },
          { $sort: { count: -1 } },
        ],

        genderDistribution: [
          { $group: { _id: '$gender', count: { $sum: 1 } } },
          { $project: { _id: 0, gender: '$_id', count: 1 } },
        ],

        topCities: [
          { $group: { _id: '$location.city', count: { $sum: 1 } } },
          { $sort: { count: -1 } },
          { $limit: 10 },
          { $project: { _id: 0, city: '$_id', count: 1 } },
        ],

        ageDistribution: [
          {
            $addFields: {
              age: {
                $cond: [
                  // IF dob exists and is not null
                  { $ifNull: ['$dob', false] }, 
                  // THEN calculate the age
                  {
                    $floor: {
                      $divide: [
                        { $subtract: [new Date(), '$dob'] }, // Fixed field name to $dob
                        1000 * 60 * 60 * 24 * 365.25, // Milliseconds in a year
                      ],
                    },
                  },
                  // ELSE return null (these go to the 'Unknown' bucket)
                  null 
                ],
              },
            },
          },
          {
            $bucket: {
              groupBy: '$age',
              boundaries: [0, 18, 25, 35, 45, 55, 65, 100],
              default: 'Unknown', // The 103k users will safely land here
              output: { count: { $sum: 1 } },
            },
          },
        ],
      },
    },
  ]);

  return {
    totalFans:          summary.totalFans[0]?.count ?? 0,
    newFansLast30Days:  summary.newFans[0]?.count ?? 0,
    acquisitionSources: summary.acquisitionSources,
    genderDistribution: summary.genderDistribution,
    topCities:          summary.topCities,
    ageDistribution:    summary.ageDistribution,
    filtersApplied:     filters,
  };
};

// ─── 2. Revenue Overview ─────────────────────────────────────────────────────

export const fetchRevenueOverview = async (organizationId, filters = {}) => {
  const oid          = toObjectId(organizationId);
  const thirtyDaysAgo = daysAgo(NEW_FAN_WINDOW_DAYS);
 
  const baseMatch   = buildLegacyTicketMatch(oid, filters);
  const recentMatch = buildLegacyTicketMatch(oid,
    // Don't overwrite an explicit dateRange filter with the 30-day default
    filters.dateRange
      ? filters
      : { ...filters, dateRange: { from: thirtyDaysAgo } }
  );
 
  const [summary] = await TixmojoPhpTickets.aggregate([
    { $match: baseMatch },
    {
      $facet: {
 
        // ── Total revenue (active tickets only) ───────────────────────────
        totalRevenue: [
          { $group: { _id: null, total: { $sum: ACTIVE_REVENUE_EXPR } } },
          { $project: { _id: 0, total: 1 } },
        ],
 
        // ── Revenue in the last 30 days (or supplied dateRange) ───────────
        recentRevenue: [
          { $match: recentMatch },
          { $group: { _id: null, total: { $sum: ACTIVE_REVENUE_EXPR } } },
          { $project: { _id: 0, total: 1 } },
        ],
 
        // ── Revenue & ticket count broken down by event ───────────────────
        // event.id is a Number in the legacy schema, not an ObjectId.
        // We include event.name so callers don't need a second lookup.
        revenueByEvent: [
          {
            $group: {
              _id:         "$event.id",
              eventName:   { $first: "$event.name" },
              revenue:     { $sum: ACTIVE_REVENUE_EXPR },
              // ticketsSold = sum of active ticket quantities across all bookings
              ticketsSold: {
                $sum: {
                  $size: {
                    $filter: {
                      input: "$tickets",
                      cond:  { $eq: ["$$this.status", 1] },
                    },
                  },
                },
              },
              bookingCount: { $sum: 1 },
            },
          },
          { $sort: { revenue: -1 } },
          {
            $project: {
              _id:          0,
              eventId:      "$_id",
              eventName:    1,
              revenue:      1,
              ticketsSold:  1,
              bookingCount: 1,
            },
          },
        ],
 
        // ── Unique paying fans ────────────────────────────────────────────
        payingFansCount: [
          { $group: { _id: "$contact_id" } },
          { $count: "count" },
        ],
      },
    },
  ]);
 
  const totalRevenue = summary.totalRevenue[0]?.total    ?? 0;
  const payingFans   = summary.payingFansCount[0]?.count ?? 0;
  const avgLTV       = payingFans > 0
    ? +(totalRevenue / payingFans).toFixed(2)
    : 0;
 
  // ── Top spenders — pulled from FanProfile.metrics (kept in sync separately)
  const fanMatch   = buildFanMatch(oid, filters);
  const topSpenders = await FanProfile.find(fanMatch)
    .sort({ "metrics.totalSpent": -1 })
    .limit(TOP_SPENDER_LIMIT)
    .select("_id displayName metrics.totalSpent metrics.totalOrders")
    .lean();
 
  return {
    totalRevenue,
    revenueLastt30Days:   summary.recentRevenue[0]?.total ?? 0,
    averageLifetimeValue: avgLTV,
    payingFansCount:      payingFans,
    revenueByEvent:       summary.revenueByEvent,
    topSpenders: topSpenders.map((f) => ({
      fanProfileId: f._id,
      displayName:  f.displayName,
      totalSpent:   f.metrics?.totalSpent  ?? 0,
      totalOrders:  f.metrics?.totalOrders ?? 0,
    })),
    filtersApplied: filters,
  };
};

/**
 * Revenue metrics derived from paid Tickets and FanProfile.metrics.
 * Date filter narrows ticket creation window.
 * Tag/location filters narrow which fans are included in top spenders.
 */

export const fetchTicketStats = async (organizationId, filters = {}) => {
  const oid = toObjectId(organizationId);
  const ticketMatch = buildTicketMatch(oid, filters); // top-level match stays the same

  const [stats] = await TixmojoPhpTickets.aggregate([
    { $match: ticketMatch },

    // Unwind so each ticket sub-document becomes its own pipeline document
    { $unwind: '$tickets' },

    {
      $group: {
        _id:              null,
        totalTickets:     { $sum: 1 },
        // All unwound tickets are "paid" — status 1 = active, 0 = refunded
        paidTickets:      { $sum: { $cond: [{ $eq: ['$tickets.status', 1] }, 1, 0] } },
        checkedIn:        { $sum: { $cond: [{ $eq: ['$tickets.scan_status', true] }, 1, 0] } },
        cancelledRefunds: { $sum: { $cond: [{ $eq: ['$tickets.status', 0] }, 1, 0] } },
      },
    },

    {
      $project: {
        _id:              0,
        totalTickets:     1,
        paidTickets:      1,
        checkedIn:        1,
        cancelledRefunds: 1,
        // Calculate No-Show Rate: ((paidTickets - checkedIn) / paidTickets) * 100
        noShowRate: {
          $cond: [
            { $gt: ['$paidTickets', 0] }, // Make sure we don't divide by zero
            {
              $round: [
                { 
                  $multiply: [
                    { 
                      $divide: [
                        { $subtract: ['$paidTickets', '$checkedIn'] }, // Get the no-show count
                        '$paidTickets' // Divide by expected attendees
                      ] 
                    }, 
                    100 // Convert to percentage
                  ] 
                },
                2 // Round to 2 decimal places
              ],
            },
            0, // Default to 0 if there are no paid tickets
          ],
        },
        cancellationRate: {
          $cond: [
            { $gt: ['$totalTickets', 0] },
            {
              $round: [
                { $multiply: [{ $divide: ['$cancelledRefunds', '$totalTickets'] }, 100] },
                2,
              ],
            },
            0,
          ],
        },
      },
    },
  ]);

  console.log("Stats: ", stats);

  return stats ?? {
    totalTickets:     0,
    paidTickets:      0,
    checkedIn:        0,
    cancelledRefunds: 0,
    noShowRate:       0,
    cancellationRate: 0,
  };
};

// ─── 4. Fan Activity & Purchase Behaviour ─────────────────────────────────────

/**
 * Derived from FanProfile.metrics (precomputed) — avoids re-aggregating tickets.
 * All three filters apply here since this is fan-centric.
 */
export const fetchFanActivityFromTickets = async (organizationId, filters = {}) => {
  const oid = toObjectId(organizationId);
  const inactivityCutoff = daysAgo(INACTIVITY_THRESHOLD_DAYS);

  // Step 1: collapse to one doc per contact with their booking stats
  // All subsequent facets run against this collapsed view
  const perContactPipeline = [
    { $match: { organizationId: oid } },
    {
      $group: {
        _id:             "$contact_id",
        totalBookings:   { $sum: 1 },
        lastPurchaseAt:  { $max: "$date" },
      },
    },
  ];

  const [summary] = await TixmojoPhpTickets.aggregate([
    ...perContactPipeline,
    {
      $facet: {
        repeatBuyers: [
          { $match: { totalBookings: { $gt: 1 } } },
          { $count: "count" },
        ],

        oneTimeBuyers: [
          { $match: { totalBookings: 1 } },
          { $count: "count" },
        ],

        inactiveFans: [
          { $match: { lastPurchaseAt: { $lt: inactivityCutoff } } },
          { $count: "count" },
        ],

        avgTicketsPerFan: [
          {
            $group: {
              _id: null,
              avg: { $avg: "$totalBookings" },
            },
          },
          { $project: { _id: 0, avg: { $round: ["$avg", 2] } } },
        ],

        mostRecentPurchase: [
          { $sort: { lastPurchaseAt: -1 } },
          { $limit: 1 },
          { $project: { _id: 0, lastPurchaseAt: 1 } },
        ],
      },
    },
  ]);

  return {
    repeatBuyers:       summary.repeatBuyers[0]?.count       ?? 0,
    oneTimeBuyers:      summary.oneTimeBuyers[0]?.count      ?? 0,
    inactiveFans:       summary.inactiveFans[0]?.count       ?? 0,
    avgTicketsPerFan:   summary.avgTicketsPerFan[0]?.avg      ?? 0,
    mostRecentPurchase: summary.mostRecentPurchase[0]?.lastPurchaseAt ?? null,
  };
};

// ─── 5. Segmentation ─────────────────────────────────────────────────────────

/**
 * Returns segment counts only.
 * High-spender threshold is computed dynamically from the filtered fan distribution.
 * All three filters apply since segments are fan-centric.
 */
export const fetchSegmentation = async (organizationId, filters = {}) => {
  const oid = toObjectId(organizationId);
  const thirtyDaysAgo    = daysAgo(NEW_FAN_WINDOW_DAYS);
  const inactivityCutoff = daysAgo(INACTIVITY_THRESHOLD_DAYS);
  const fanMatch = buildFanMatch(oid, filters);

  // Determine high-spender threshold from top percentile of the filtered fan set
  const allSpends = await FanProfile.find(fanMatch)
    .select('metrics.totalSpent')
    .lean();

  const sorted = allSpends
    .map((f) => f.metrics?.totalSpent ?? 0)
    .sort((a, b) => a - b);

  const thresholdIndex      = Math.floor(sorted.length * HIGH_SPENDER_PERCENTILE);
  const highSpenderThreshold = sorted[thresholdIndex] ?? 0;

  const [segments] = await FanProfile.aggregate([
    { $match: fanMatch },
    {
      $facet: {
        highSpenders: [
          { $match: { 'metrics.totalSpent': { $gte: highSpenderThreshold } } },
          { $count: 'count' },
        ],
        repeatCustomers: [
          { $match: { 'metrics.totalOrders': { $gt: 1 } } },
          { $count: 'count' },
        ],
        inactiveFans: [
          { $match: { 'metrics.lastPurchaseAt': { $lt: inactivityCutoff } } },
          { $count: 'count' },
        ],
        newFans: [
          {
            $match: filters.dateRange
              ? {} // already constrained by fanMatch.createdAt
              : { createdAt: { $gte: thirtyDaysAgo } },
          },
          { $count: 'count' },
        ],
      },
    },
  ]);

  return {
    highSpenders:    { count: segments.highSpenders[0]?.count ?? 0, threshold: highSpenderThreshold },
    repeatCustomers: { count: segments.repeatCustomers[0]?.count ?? 0 },
    inactiveFans:    { count: segments.inactiveFans[0]?.count ?? 0, inactiveDaysThreshold: INACTIVITY_THRESHOLD_DAYS },
    newFans:         { count: segments.newFans[0]?.count ?? 0, windowDays: NEW_FAN_WINDOW_DAYS },
    filtersApplied:  filters,
  };
};

// ─── 6. Marketing Reach ───────────────────────────────────────────────────────

/**
 * Consent-based opt-in rates and total reachable audience.
 * No email addresses or phone numbers are returned.
 * All three filters apply — shows reachable audience within the filtered segment.
 */
export const fetchMarketingReach = async (organizationId, filters = {}) => {
  const oid = toObjectId(organizationId);
  const fanMatch = buildFanMatch(oid, filters);

  const [summary] = await FanProfile.aggregate([
    {
      $match: {
        ...fanMatch,
        deletedAt: null // 🔥 IMPORTANT: exclude soft-deleted fans
      }
    },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },

        emailOptIns: {
          $sum: {
            $cond: [{ $eq: ['$consent.emailOptIn', true] }, 1, 0]
          }
        },

        smsOptIns: {
          $sum: {
            $cond: [{ $eq: ['$consent.smsOptIn', true] }, 1, 0]
          }
        },

        reachable: {
          $sum: {
            $cond: [
              {
                $or: [
                  { $eq: ['$consent.emailOptIn', true] },
                  { $eq: ['$consent.smsOptIn', true] }
                ]
              },
              1,
              0
            ]
          }
        }
      }
    },
    {
      $project: {
        _id: 0,
        totalFans: '$total',
        emailOptIns: 1,
        smsOptIns: 1,
        reachableAudience: '$reachable',

        emailOptInRate: {
          $cond: [
            { $eq: ['$total', 0] },
            0,
            {
              $round: [
                { $multiply: [{ $divide: ['$emailOptIns', '$total'] }, 100] },
                2
              ]
            }
          ]
        },

        smsOptInRate: {
          $cond: [
            { $eq: ['$total', 0] },
            0,
            {
              $round: [
                { $multiply: [{ $divide: ['$smsOptIns', '$total'] }, 100] },
                2
              ]
            }
          ]
        }
      }
    }
  ]);

  console.log("Dashboard Summary: ", summary);

  return summary ?? {
    totalFans: 0,
    emailOptIns: 0,
    smsOptIns: 0,
    reachableAudience: 0,
    emailOptInRate: 0,
    smsOptInRate: 0,
  };
};