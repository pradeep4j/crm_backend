/**
 * modules/communications/phoneEnrichment.service.js
 *
 * Core enrichment logic for contact_name and location fields on
 * CallLog and SmsLog documents.
 *
 * Enrichment priority:
 *   contact_name  →  FanProfile.displayName  >  Order.customer.name  >  keep null
 *   location      →  FanProfile.location[]   >  country-code default  >  keep []
 *
 * "Phone-as-name" detection: if the stored contact_name is essentially
 * the same digit sequence as the contact_number, it is treated as absent
 * so a real name can be resolved from our CRM data.
 */

import { ParseError, parsePhoneNumberWithError } from 'libphonenumber-js';
import { FanProfile } from '../../models/fanProfile.js';
import { Order }      from '../../models/masterOrder.model.js';
import { CallLog, SmsLog } from './communications.model.js';
import { TixmojoPhpTickets } from '../../models/TixmojoPhpTickets.model.js';
import { Events } from '../../models/masterEvents.model.js';

// ---------------------------------------------------------------------------
// Country code → human-readable country name
// ISO 3166-1 alpha-2 → display name (subset covering common markets)
// Extend this map as needed.
// ---------------------------------------------------------------------------

const ISO_TO_COUNTRY = {
  AU: 'Australia',
  US: 'United States',
  GB: 'United Kingdom',
  CA: 'Canada',
  NZ: 'New Zealand',
  IN: 'India',
  SG: 'Singapore',
  MY: 'Malaysia',
  AE: 'United Arab Emirates',
  ZA: 'South Africa',
  IE: 'Ireland',
  PH: 'Philippines',
  HK: 'Hong Kong',
  NG: 'Nigeria',
  GH: 'Ghana',
  KE: 'Kenya',
  PK: 'Pakistan',
  LK: 'Sri Lanka',
  BB: 'Barbados',
  TT: 'Trinidad and Tobago',
  JM: 'Jamaica',
  FJ: 'Fiji',
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalizes a phone number to E.164 format for consistent matching.
 * Handles both "+61412345678" and "61412345678" formats.
 * Returns null if the number cannot be parsed.
 *
 * @param {string} number
 * @returns {string | null}  — E.164 format string or null
 */
function normalizeToE164(number) {
  if (!number) return null;
  const num = String(number).trim();
  
  try {
    // Try to parse as-is first (handles "+61..." format)
    let parsed = parsePhoneNumberWithError(num);
    if (parsed) return parsed.format('E.164');
  } catch (err) {
    // If parsing fails and number doesn't start with +, prepend it
    if (num && !num.startsWith('+')) {
      try {
        const parsed = parsePhoneNumberWithError('+' + num);
        if (parsed) return parsed.format('E.164');
      } catch (innerErr) {
        // Inner parse also failed, fall through to null
      }
    }
  }
  
  return null;
}

/**
 * Parses an E.164 (or local) number and returns a default location entry
 * derived purely from the country dialling code.
 * Returns null if the number cannot be parsed.
 *
 * @param {string} number
 * @returns {{ country: string, isPrimary: boolean } | null}
 */
function defaultLocationFromNumber(number) {
  if (!number) return null;
  try {
    const parsed  = parsePhoneNumberWithError(number);
    const isoCode = parsed?.country;          // e.g. 'AU', 'US'
    const country = isoCode ? (ISO_TO_COUNTRY[isoCode] ?? isoCode) : null;
    if (!country) return null;
    return { country, city: null, state: null, isPrimary: true };
  } catch (err) {
    if (err instanceof ParseError) return null;
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Main enrichment function
// ---------------------------------------------------------------------------

// ─────────────────────────────────────────────────────────────────────────────
//  enrichPhoneNumbers.js
//
//  Hierarchy for resolving a phone number → location (richest wins, stops at
//  first hit):
//
//    1. fan_primary      FanProfile.location where isPrimary === true
//    2. fan_any          FanProfile.location (first entry)
//    3. legacy_ticket_fan  TixmojoPhpTickets.phone → contact_id → FanProfile.location
//    4. event_timezone   Order.customer.phone → eventId → Events.dates.timezone
//                        (parsed: "Australia/Sydney" → { city: "Sydney", country: "AU" })
//    5. order_currency   Order.financials.currency → country only (AUD→AU, USD→US)
//    6. phone_prefix     defaultLocationFromNumber() (existing E.164 country-code)
//
//  Name resolution is unchanged: FanProfile.displayName → Order.customer.name.
// ─────────────────────────────────────────────────────────────────────────────

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Parse an IANA timezone string into a rough location.
 * "Australia/Sydney"   → { city: "Sydney",   country: "AU", state: null }
 * "America/New_York"   → { city: "New York", country: "US", state: null }
 * "Asia/Singapore"     → { city: "Singapore",country: "SG", state: null }
 *
 * Country codes are inferred from a small TZ-region lookup. Unknown → country:null.
 */
const TZ_REGION_TO_COUNTRY = {
  // Oceania
  'Australia':  'AU',
  'Pacific':    null,  // too broad; handled case-by-case below
  // Americas
  'America':    null,  // handled via specific city mapping below
  // Europe
  'Europe':     null,
  // Asia
  'Asia':       null,
};

// Specific city → country overrides where region alone is ambiguous
const TZ_CITY_TO_COUNTRY = {
  // Asia
  'Singapore':  'SG',
  'Kolkata':    'IN', 'Calcutta': 'IN', 'Mumbai': 'IN', 'Delhi': 'IN',
  'Dubai':      'AE',
  'Tokyo':      'JP',
  'Hong_Kong':  'HK',
  'Shanghai':   'CN', 'Beijing': 'CN',
  'Seoul':      'KR',
  'Bangkok':    'TH',
  'Jakarta':    'ID',
  'Manila':     'PH',
  'Kuala_Lumpur': 'MY',
  // Europe
  'London':     'GB', 'Dublin': 'IE', 'Paris': 'FR', 'Berlin': 'DE',
  'Madrid':     'ES', 'Rome': 'IT',  'Amsterdam': 'NL', 'Brussels': 'BE',
  // Americas — US cities
  'New_York':   'US', 'Los_Angeles': 'US', 'Chicago': 'US', 'Denver': 'US',
  'Phoenix':    'US', 'Anchorage': 'US',  'Honolulu': 'US',
  // Americas — others
  'Toronto':    'CA', 'Vancouver': 'CA', 'Montreal': 'CA',
  'Mexico_City':'MX',
  'Sao_Paulo':  'BR',
  // Pacific
  'Auckland':   'NZ',
  'Fiji':       'FJ',
};

function parseTimezone(tz) {
  if (!tz || typeof tz !== 'string') return null;
  const parts = tz.split('/');
  if (parts.length < 2) return null;

  const region = parts[0];
  const cityRaw = parts[parts.length - 1]; // e.g. "Argentina/Buenos_Aires" → "Buenos_Aires"
  const city = cityRaw.replace(/_/g, ' ');

  const country =
    TZ_CITY_TO_COUNTRY[cityRaw] ??
    TZ_REGION_TO_COUNTRY[region] ??
    null;

  return { city, state: null, country, isPrimary: false };
}

/**
 * ISO-4217 currency → ISO-3166 country (rough; for weak fallback only).
 */
const CURRENCY_TO_COUNTRY = {
  AUD: 'AU', USD: 'US', SGD: 'SG', NZD: 'NZ', GBP: 'GB',
  EUR: null, // multi-country, skip
  INR: 'IN', CAD: 'CA', JPY: 'JP', HKD: 'HK', MYR: 'MY',
  THB: 'TH', IDR: 'ID', PHP: 'PH', AED: 'AE',
};

function locationFromCurrency(currency) {
  if (!currency) return null;
  const country = CURRENCY_TO_COUNTRY[currency.toUpperCase()];
  if (!country) return null;
  return { city: null, state: null, country, isPrimary: false };
}

/**
 * Pick the primary location entry from a FanProfile.location array,
 * falling back to the first entry if none is flagged primary.
 */
function pickFanLocation(locations) {
  if (!locations?.length) return { tier: null, loc: null };
  const primary = locations.find((l) => l.isPrimary);
  if (primary) return { tier: 'fan_primary', loc: [primary] };
  return { tier: 'fan_any', loc: [locations[0]] };
}

// ─────────────────────────────────────────────────────────────────────────────
//  Main
// ─────────────────────────────────────────────────────────────────────────────

export async function enrichPhoneNumbers(userId, organizationId, numbers) {
  if (!numbers?.length) return { matched: 0, updated: 0 };

  // ── 0. Normalize to E.164 ──────────────────────────────────────────────────
  const normalizedToOriginal = new Map();
  const normalizedNumbers = numbers
    .map((num) => {
      const normalized = normalizeToE164(num);
      if (normalized) normalizedToOriginal.set(normalized, num);
      return normalized;
    })
    .filter(Boolean);

  if (normalizedNumbers.length === 0) {
    console.log('[PhoneEnrichment] No valid phone numbers after normalization — skipping batch');
    return { matched: 0, updated: 0 };
  }

  if (normalizedNumbers.length < numbers.length) {
    console.warn(
      `[PhoneEnrichment] Normalized ${numbers.length} → ${normalizedNumbers.length} valid numbers ` +
      `(${numbers.length - normalizedNumbers.length} unparseable, discarded)`
    );
  }

  // ── 1. Tier 6 default: country from E.164 prefix ───────────────────────────
  /** @type {Map<string, object[]>} */
  const defaultLocMap = new Map();
  for (const num of normalizedNumbers) {
    const loc = defaultLocationFromNumber(num);
    defaultLocMap.set(num, loc ? [loc] : []);
  }

  // ── 2. Tier 1 & 2: FanProfile (direct phone match) ─────────────────────────
  const fanProfiles = await FanProfile.find({
    organizationId,
    deletedAt: null,
    $or: [
      { phone:  { $in: normalizedNumbers } },
      { phones: { $in: normalizedNumbers } },
    ],
  })
    .select('phone phones displayName location')
    .lean();

  /** number → { name, location, tier } */
  const fanMap = new Map();

  for (const fan of fanProfiles) {
    const ownedNumbers = [
      ...(fan.phone  ? [fan.phone]  : []),
      ...(fan.phones ?? []),
    ];

    for (const num of ownedNumbers) {
      const normalizedNum = normalizeToE164(num);
      if (!normalizedNum || !normalizedNumbers.includes(normalizedNum)) continue;

      const { tier, loc } = pickFanLocation(fan.location);

      fanMap.set(normalizedNum, {
        name:     fan.displayName || null,
        location: loc,
        tier,   // 'fan_primary' | 'fan_any' | null (no location at all on profile)
      });
    }
  }

  // ── 3. Tier 3: TixmojoPhpTickets → FanProfile (legacy phone bridge) ────────
  // For numbers still missing a location, try legacy ticket records which
  // sometimes carry a phone not synced into FanProfile.phones.
  const needsLocationAfterTier2 = normalizedNumbers.filter((n) => {
    const f = fanMap.get(n);
    return !f || !f.location || f.location.length === 0;
  });

  /** number → { contactId, ticketEventId } */
  const legacyTicketHits = new Map();

  if (needsLocationAfterTier2.length > 0) {
    const legacyTickets = await TixmojoPhpTickets.find({
      organizationId,
      phone: { $in: needsLocationAfterTier2 }, // NOTE: assumes legacy phone stored raw; see caveat in doc
    })
      .sort({ date: -1 }) // most recent ticket wins
      .select('phone contact_id event')
      .lean();

    for (const t of legacyTickets) {
      const normalized = normalizeToE164(t.phone);
      if (!normalized || legacyTicketHits.has(normalized)) continue;
      legacyTicketHits.set(normalized, {
        contactId:     t.contact_id,
        ticketEventId: t.event?.id ?? null,
      });
    }

    // Batch fetch the referenced FanProfiles for their location
    const bridgeContactIds = [...new Set(
      [...legacyTicketHits.values()].map((v) => v.contactId).filter(Boolean)
    )];

    if (bridgeContactIds.length > 0) {
      const bridgeProfiles = await FanProfile.find({
        _id: { $in: bridgeContactIds },
        organizationId,
        deletedAt: null,
      })
        .select('_id displayName location')
        .lean();

      const byId = new Map(bridgeProfiles.map((p) => [String(p._id), p]));

      for (const [num, hit] of legacyTicketHits.entries()) {
        const profile = byId.get(String(hit.contactId));
        if (!profile?.location?.length) continue;

        const { loc } = pickFanLocation(profile.location);
        if (!loc) continue;

        const existing = fanMap.get(num) || {};
        fanMap.set(num, {
          name:     existing.name || profile.displayName || null,
          location: loc,
          tier:     'legacy_ticket_fan',
        });
      }
    }
  }

  // ── 4. Order-based tiers (4 & 5) + name fallback ───────────────────────────
  // Fetch orders once for any number still lacking a name OR location.
  const needsOrderLookup = normalizedNumbers.filter((n) => {
    const f = fanMap.get(n);
    const hasName = f?.name;
    const hasLocation = f?.location?.length > 0;
    return !hasName || !hasLocation;
  });

  /** number → { name, eventId, currency } (most recent non-refunded order) */
  const orderMap = new Map();

  if (needsOrderLookup.length > 0) {
    const orders = await Order.find({
      organizationId,
      'customer.phone': { $in: needsOrderLookup },
    })
      .sort({ createdAt: -1 }) // most recent wins
      .select('customer.phone customer.name eventId financials.currency')
      .lean();

    for (const order of orders) {
      const normalizedNum = normalizeToE164(order.customer?.phone);
      if (!normalizedNum || orderMap.has(normalizedNum)) continue;
      orderMap.set(normalizedNum, {
        name:     order.customer?.name || null,
        eventId:  order.eventId || null,
        currency: order.financials?.currency || null,
      });
    }
  }

  // ── 4a. Tier 4: resolve Events timezone for orders whose number still lacks location ──
  const eventIdsToFetch = [];
  for (const num of needsOrderLookup) {
    const f = fanMap.get(num);
    if (f?.location?.length > 0) continue; // already covered by tiers 1-3
    const order = orderMap.get(num);
    if (order?.eventId) eventIdsToFetch.push(order.eventId);
  }

  /** eventId (string) → timezone string */
  const eventTzMap = new Map();
  if (eventIdsToFetch.length > 0) {
    const uniqueEventIds = [...new Set(eventIdsToFetch.map(String))];
    const events = await Events.find({
      _id: { $in: uniqueEventIds },
      organizationId,
    })
      .select('_id dates.timezone')
      .lean();

    for (const ev of events) {
      if (ev.dates?.timezone) eventTzMap.set(String(ev._id), ev.dates.timezone);
    }
  }

  // ── 5. Merge into final enrichment map ─────────────────────────────────────
  /** number → { contact_name, location, is_contacted, location_source } */
  const enriched = new Map();

  for (const num of normalizedNumbers) {
    const fan        = fanMap.get(num);
    const order      = orderMap.get(num);
    const defaultLoc = defaultLocMap.get(num) ?? [];

    // Name: fan → order → null
    const resolvedName = fan?.name || order?.name || null;

    // Location: cascade through tiers, stop at first hit
    let resolvedLocation = [];
    let locationSource   = 'none';

    if (fan?.location?.length > 0 && fan.tier) {
      // Tiers 1, 2, or 3 (already tagged on the fanMap entry)
      resolvedLocation = fan.location;
      locationSource   = fan.tier;
    } else if (order?.eventId && eventTzMap.has(String(order.eventId))) {
      // Tier 4: event timezone
      const tzLoc = parseTimezone(eventTzMap.get(String(order.eventId)));
      if (tzLoc) {
        resolvedLocation = [tzLoc];
        locationSource   = 'event_timezone';
      }
    }

    if (resolvedLocation.length === 0 && order?.currency) {
      // Tier 5: order currency
      const curLoc = locationFromCurrency(order.currency);
      if (curLoc) {
        resolvedLocation = [curLoc];
        locationSource   = 'order_currency';
      }
    }

    if (resolvedLocation.length === 0 && defaultLoc.length > 0) {
      // Tier 6: phone prefix
      resolvedLocation = defaultLoc;
      locationSource   = 'phone_prefix';
    }

    const isContacted = fan || order ? 1 : 0;

    enriched.set(num, {
      contact_name:    resolvedName,
      location:        resolvedLocation,
      is_contacted:    isContacted,
      location_source: locationSource,
    });
  }

  // ── 6. Bulk-write CallLog ──────────────────────────────────────────────────
  let totalUpdated = 0;

  const phoneLikeRegex = /^\+?[\d\s\-().]+$/;

  const buildOps = () => {
    const ops = [];
    for (const [num, e] of enriched.entries()) {
      const originalNumber = normalizedToOriginal.get(num) || num;

      ops.push({
        updateMany: {
          filter: {
            userId,
            contact_number: originalNumber,
            $or: [
              { contact_name: null },
              { contact_name: { $exists: false } },
              { contact_name: originalNumber },
              { contact_name: phoneLikeRegex },
            ],
          },
          update: {
            $set: {
              ...(e.contact_name !== null && { contact_name: e.contact_name }),
              locations:       e.location,
              is_contacted:    e.is_contacted,
              location_source: e.location_source,
            },
          },
        },
      });
    }
    return ops;
  };

  const callOps = buildOps();
  if (callOps.length > 0) {
    const callResult = await CallLog.bulkWrite(callOps, { ordered: false });
    totalUpdated += callResult.modifiedCount;
  }
  console.log('Call Logs operations :', callOps.length);

  // ── 7. Bulk-write SmsLog ───────────────────────────────────────────────────
  const smsOps = buildOps();
  if (smsOps.length > 0) {
    const smsResult = await SmsLog.bulkWrite(smsOps, { ordered: false });
    totalUpdated += smsResult.modifiedCount;
  }
  console.log('SMS Logs operations :', smsOps.length);

  // ── 8. Summary ─────────────────────────────────────────────────────────────
  const matched = [...enriched.values()].filter(
    (e) => e.contact_name || e.location.length > 0
  ).length;

  // Tier distribution — useful for monitoring enrichment quality over time
  const tierBreakdown = [...enriched.values()].reduce((acc, e) => {
    acc[e.location_source] = (acc[e.location_source] || 0) + 1;
    return acc;
  }, {});

  console.log(
    `[PhoneEnrichment] Batch complete — ` +
    `${normalizedNumbers.length} normalized | ${matched} enriched | ${totalUpdated} records updated | ` +
    `tiers: ${JSON.stringify(tierBreakdown)}`
  );

  return { matched, updated: totalUpdated, tierBreakdown, enriched };
}

// ---------------------------------------------------------------------------
// Collect distinct contact_numbers for a userId post-sync
// Called by the justCallSync worker to build the enrichment input set.
// ---------------------------------------------------------------------------

/**
 * Returns all distinct contact_number values across CallLog + SmsLog for
 * a given user, optionally filtered to records synced after `sinceDate`.
 *
 * @param {string}    userId
 * @param {Date|null} sinceDate  — pass null for a full scan
 * @returns {Promise<string[]>}
 */
export async function collectDistinctNumbers(userId, sinceDate = null) {
  const filter = { userId, contact_number: { $ne: null } };
  if (sinceDate) filter.created_at = { $gte: sinceDate };

  const [callNumbers, smsNumbers] = await Promise.all([
    CallLog.distinct('contact_number', filter),
    SmsLog.distinct('contact_number',  filter),
  ]);

  // Final dedup across both collections
  return [...new Set([...callNumbers, ...smsNumbers])];
}

// ---------------------------------------------------------------------------
// Enrichment for Master collections (new flow post-normalization)
// ---------------------------------------------------------------------------

/**
 * Enriches MasterCalls and MasterSms records with contact data from FanProfile, 
 * Order, and Events collections.
 *
 * After enrichment, updates fanProfileId and enrichmentStatus on master records.
 *
 * Enriches MasterCalls and MasterSms records by linking to FanProfile.
 * Also considers Order data for context, but only links existing FanProfile.
 *
 * This enrichment:
 * - Queries FanProfile by matching contactNumber
 * - Also queries Order by customer.phone (optional secondary source)
 * - Links fanProfileId to master record if found
 * - Updates enrichmentStatus to 'enriched'
 * - Does NOT modify raw CallLogs or TwilioLogs
 * - Does NOT add synthetic data; only links existing FanProfile
 *
 * @param {string}   userId
 * @param {string}   organizationId
 * @param {string[]} masterCallIds   — MasterCall _ids to enrich
 * @param {string[]} masterSmsIds    — MasterSms _ids to enrich
 * @returns {Promise<{ recordsEnriched: number, fanProfilesMatched: number }>}
 */
// export async function enrichPhoneNumbersAndUpdateMaster(userId, organizationId, masterCallIds = [], masterSmsIds = []) {
//   const { MasterCall } = await import('../../models/MasterCalls.model.js');
//   const { MasterSms } = await import('../../models/MasterSms.model.js');

//   // Check for valid inputs
//   if ((!masterCallIds?.length && !masterSmsIds?.length) || 
//       (masterCallIds?.length === 0 && masterSmsIds?.length === 0)) {
//     return { recordsEnriched: 0, fanProfilesMatched: 0 };
//   }

//   // ─── 1. Fetch master records ──────────────────────────────────────────────

//   const masterCalls = masterCallIds?.length 
//     ? await MasterCall.find({ _id: { $in: masterCallIds } }, { _id: 1, contactNumber: 1 }).lean()
//     : [];

//   const masterSms = masterSmsIds?.length
//     ? await MasterSms.find({ _id: { $in: masterSmsIds } }, { _id: 1, contactNumber: 1 }).lean()
//     : [];

//   const allMasterRecords = [...masterCalls, ...masterSms];
  
//   if (allMasterRecords.length === 0) {
//     console.log(`[PhoneEnrichment Master] No master records found — user ${userId}`);
//     return { recordsEnriched: 0, fanProfilesMatched: 0 };
//   }

//   // ─── 2. Extract unique contact numbers ────────────────────────────────────

//   const contactNumbers = [
//     ...new Set(
//       allMasterRecords
//         .map((d) => d.contactNumber)
//         .filter(Boolean)
//     ),
//   ];

//   if (contactNumbers.length === 0) {
//     console.log(`[PhoneEnrichment Master] No contact numbers in master records — user ${userId}`);
//     return { recordsEnriched: 0, fanProfilesMatched: 0 };
//   }

//   // ─── 3. Fetch FanProfiles by phone number ─────────────────────────────────

//   const fanProfiles = await FanProfile.find({
//     organizationId,
//     deletedAt: null,
//     $or: [
//       { phone: { $in: contactNumbers } },
//       { phones: { $in: contactNumbers } },
//     ],
//   })
//     .select('_id phone phones displayName location')
//     .lean();

//   // Build map: contactNumber → fanProfileId
//   const fanProfileMap = new Map();
//   for (const fan of fanProfiles) {
//     const ownedNumbers = [
//       ...(fan.phone ? [fan.phone] : []),
//       ...(fan.phones ?? []),
//     ];

//     for (const num of ownedNumbers) {
//       if (contactNumbers.includes(num) && !fanProfileMap.has(num)) {
//         fanProfileMap.set(num, fan._id.toString());
//       }
//     }
//   }

//   const locationMap = new Map();

//   for (const fan of fanProfiles) {
//     const ownedNumbers = [
//       ...(fan.phone ? [fan.phone] : []),
//       ...(fan.phones ?? []),
//     ];

//     for (const num of ownedNumbers) {
//       if (!contactNumbers.includes(num)) continue;

//       const primaryLoc =
//         fan.location?.find(l => l.isPrimary) ||
//         fan.location?.[0] ||
//         null;

//       if (primaryLoc) {
//         locationMap.set(num, [primaryLoc]);
//       }
//     }
//   }

//   for (const num of contactNumbers) {
//     if (locationMap.has(num)) continue;

//     const fallback = defaultLocationFromNumber(num);

//     if (fallback) {
//       locationMap.set(num, [fallback]);
//     }
//   }

//   // ─── 4. Also enrich from Orders (fallback/secondary source) ─────────────────

//   // For contact numbers not yet matched to FanProfile, try Orders
//   const unmatchedNumbers = contactNumbers.filter((num) => !fanProfileMap.has(num));
  
//   if (unmatchedNumbers.length > 0) {
//     const orders = await Order.find({
//       organizationId,
//       'customer.phone': { $in: unmatchedNumbers },
//       status: { $ne: 'refunded' },
//     })
//       .sort({ createdAt: -1 })
//       .select('customer.phone customer.name')
//       .lean();

//     // Note: we only use Order data for context, not to store directly
//     // Orders are just considered but FanProfile is primary
//     if (orders.length > 0) {
//       console.log(`[PhoneEnrichment Master] Found ${orders.length} orders for context (FanProfile is primary)`);

//       const orderMap = new Map();

//       for (const order of orders) {
//         const num = order.customer?.phone;
//         const name = order.customer?.name;

//         if (!num || !name) continue;

//         // Keep first (most recent) occurrence due to sort
//         if (!orderMap.has(num)) {
//           orderMap.set(num, name);
//         }
//       }
//     }
//   }

//   const fanProfilesMatched = fanProfileMap.size;

//   // ─── 5. Bulk update MasterCalls with fanProfileId ────────────────────────

//   let callsEnriched = 0;
//   if (masterCalls.length > 0) {
//     const callUpdates = masterCalls
//       .map((call) => ({
//         updateOne: {
//           filter: { _id: call._id },
//           update: {
//             $set: {
//               enrichmentStatus: 'enriched',
//               enrichedAt: new Date(),

//               ...(fanProfileMap.has(call.contactNumber) && {
//                 fanProfileId: fanProfileMap.get(call.contactNumber),
//               }),

//               ...(locationMap.has(call.contactNumber) && {
//                 locations: locationMap.get(call.contactNumber),
//               }),
//             },
//           },
//         },
//       }));

//     if (callUpdates.length > 0) {
//       const result = await MasterCall.bulkWrite(callUpdates, { ordered: false });
//       callsEnriched = result.modifiedCount;
//     }
//   }

//   // ─── 6. Bulk update MasterSms with fanProfileId ──────────────────────────

//   let smsEnriched = 0;
//   if (masterSms.length > 0) {
//     const smsUpdates = masterSms
//       .map((sms) => ({
//         updateOne: {
//           filter: { _id: sms._id },
//           update: {
//             $set: {
//               enrichmentStatus: 'enriched',
//               enrichedAt: new Date(),
              
//               ...(fanProfileMap.has(sms.contactNumber) && {
//                 fanProfileId: fanProfileMap.get(sms.contactNumber),
//               }),

//               ...(locationMap.has(sms.contactNumber) && {
//                 locations: locationMap.get(sms.contactNumber),
//               }),
//             },
//           },
//         },
//       }));

//     if (smsUpdates.length > 0) {
//       const result = await MasterSms.bulkWrite(smsUpdates, { ordered: false });
//       smsEnriched = result.modifiedCount;
//     }
//   }

//   const totalEnriched = callsEnriched + smsEnriched;

//   console.log(
//     `[PhoneEnrichment Master] Enrichment complete — ` +
//     `user ${userId} | ${contactNumbers.length} unique contact numbers | ` +
//     `${fanProfilesMatched} FanProfiles matched | ${totalEnriched} master records updated`
//   );

//   return {
//     recordsEnriched: totalEnriched,
//     fanProfilesMatched,
//   };
// }

export async function enrichPhoneNumbersAndUpdateMaster(
  userId,
  organizationId,
  masterCallIds = [],
  masterSmsIds = []
) {
  const { MasterCall } = await import('../../models/MasterCalls.model.js');
  const { MasterSms } = await import('../../models/MasterSms.model.js');

  if (
    (!masterCallIds?.length && !masterSmsIds?.length) ||
    (masterCallIds?.length === 0 && masterSmsIds?.length === 0)
  ) {
    return { recordsEnriched: 0, fanProfilesMatched: 0 };
  }

  // ─── 1. Fetch master records ──────────────────────────────────────────────

  const masterCalls = masterCallIds?.length
    ? await MasterCall.find(
        { _id: { $in: masterCallIds } },
        { _id: 1, contactNumber: 1 }
      ).lean()
    : [];

  const masterSms = masterSmsIds?.length
    ? await MasterSms.find(
        { _id: { $in: masterSmsIds } },
        { _id: 1, contactNumber: 1 }
      ).lean()
    : [];

  const allMasterRecords = [...masterCalls, ...masterSms];

  if (allMasterRecords.length === 0) {
    return { recordsEnriched: 0, fanProfilesMatched: 0 };
  }

  // ─── 2. Extract unique contact numbers ────────────────────────────────────

  const contactNumbers = [
    ...new Set(
      allMasterRecords.map((d) => d.contactNumber).filter(Boolean)
    ),
  ];

  if (contactNumbers.length === 0) {
    return { recordsEnriched: 0, fanProfilesMatched: 0 };
  }

  // ─── Helper: fallback location from phone ─────────────────────────────────

  function defaultLocationFromNumber(number) {
    try {
      const parsed = require('libphonenumber-js').parsePhoneNumber(number);
      if (!parsed?.country) return null;

      return {
        city: null,
        state: null,
        country: parsed.country,
        isPrimary: true,
      };
    } catch {
      return null;
    }
  }

  // ─── 3. Fetch FanProfiles ─────────────────────────────────────────────────

  const fanProfiles = await FanProfile.find({
    organizationId,
    deletedAt: null,
    $or: [
      { phone: { $in: contactNumbers } },
      { phones: { $in: contactNumbers } },
    ],
  })
    .select('_id phone phones displayName location')
    .lean();

  const enrichmentMap = new Map();

  for (const fan of fanProfiles) {
    const ownedNumbers = [
      ...(fan.phone ? [fan.phone] : []),
      ...(fan.phones ?? []),
    ];

    for (const num of ownedNumbers) {
      if (!contactNumbers.includes(num)) continue;

      const primaryLoc =
        fan.location?.find((l) => l.isPrimary) ||
        fan.location?.[0] ||
        null;

      enrichmentMap.set(num, {
        contactName: fan.displayName || null,
        locations: primaryLoc ? [primaryLoc] : [],
        fanProfileId: fan._id.toString(),
      });
    }
  }

  const fanProfilesMatched = enrichmentMap.size;

  // ─── 4. Orders fallback (for missing names) ────────────────────────────────

  const unmatchedNumbers = contactNumbers.filter(
    (num) => !enrichmentMap.get(num)?.contactName
  );

  if (unmatchedNumbers.length > 0) {
    const orders = await Order.find({
      organizationId,
      'customer.phone': { $in: unmatchedNumbers },
      status: { $ne: 'refunded' },
    })
      .sort({ createdAt: -1 })
      .select('customer.phone customer.name')
      .lean();

    const orderMap = new Map();

    for (const order of orders) {
      const num = order.customer?.phone;
      const name = order.customer?.name;

      if (!num || !name) continue;

      if (!orderMap.has(num)) {
        orderMap.set(num, name);
      }
    }

    // Apply fallback names
    for (const num of unmatchedNumbers) {
      const existing = enrichmentMap.get(num) || {};

      if (!existing.contactName && orderMap.has(num)) {
        enrichmentMap.set(num, {
          ...existing,
          contactName: orderMap.get(num),
        });
      }
    }
  }

  // ─── 5. Location fallback (phone prefix) ──────────────────────────────────

  for (const num of contactNumbers) {
    const existing = enrichmentMap.get(num) || {};

    if (!existing.locations || existing.locations.length === 0) {
      const fallback = defaultLocationFromNumber(num);

      if (fallback) {
        enrichmentMap.set(num, {
          ...existing,
          locations: [fallback],
        });
      }
    }
  }

  // ─── 6. Update MasterCalls ────────────────────────────────────────────────

  let callsEnriched = 0;

  if (masterCalls.length > 0) {
    const callUpdates = masterCalls.map((call) => {
      const enrichment = enrichmentMap.get(call.contactNumber);

      return {
        updateOne: {
          filter: { _id: call._id },
          update: {
            $set: {
              enrichmentStatus: 'enriched',
              enrichedAt: new Date(),

              ...(enrichment?.fanProfileId && {
                fanProfileId: enrichment.fanProfileId,
              }),

              ...(enrichment?.locations && {
                locations: enrichment.locations,
              }),

              ...(enrichment?.contactName && {
                contactName: enrichment.contactName,
              }),
            },
          },
        },
      };
    });

    const result = await MasterCall.bulkWrite(callUpdates, { ordered: false });
    callsEnriched = result.modifiedCount;
  }

  // ─── 7. Update MasterSms ──────────────────────────────────────────────────

  let smsEnriched = 0;

  if (masterSms.length > 0) {
    const smsUpdates = masterSms.map((sms) => {
      const enrichment = enrichmentMap.get(sms.contactNumber);

      return {
        updateOne: {
          filter: { _id: sms._id },
          update: {
            $set: {
              enrichmentStatus: 'enriched',
              enrichedAt: new Date(),

              ...(enrichment?.fanProfileId && {
                fanProfileId: enrichment.fanProfileId,
              }),

              ...(enrichment?.locations && {
                locations: enrichment.locations,
              }),

              ...(enrichment?.contactName && {
                contactName: enrichment.contactName,
              }),
            },
          },
        },
      };
    });

    const result = await MasterSms.bulkWrite(smsUpdates, { ordered: false });
    smsEnriched = result.modifiedCount;
  }

  const totalEnriched = callsEnriched + smsEnriched;

  console.log(
    `[PhoneEnrichment Master] Done — user ${userId} | ${contactNumbers.length} numbers | ${totalEnriched} updated`
  );

  return {
    recordsEnriched: totalEnriched,
    fanProfilesMatched,
  };
}