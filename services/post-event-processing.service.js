/**
 * Event Keyword Context Service
 *
 * Post-processes Event documents and produces a structured "keyword context"
 * object for each event. The context is later used by the email-matching layer
 * to resolve which event a CRM email is referring to.
 *
 * Design principle — SIGNAL TIERS
 * ─────────────────────────────────────────────────────────────────────────────
 *  Tier 1 · EXACT identifiers   → slug, event name, seo.metaTitle
 *  Tier 2 · TEMPORAL signals    → human-readable date strings + relative labels
 *  Tier 3 · SPATIAL signals     → venue name, city, state, country, platform
 *  Tier 4 · TOPICAL signals     → category, tags, seo keywords, description
 *                                  bigrams extracted from name/description
 *  Tier 5 · STRUCTURAL signals  → location type, status, recurrence label
 *
 * Each tier is kept separate so the matching layer can weight them
 * independently (e.g. an exact slug hit = hard match, a category match alone
 * = weak signal).
 */

import Event from './Event.model.js'; // adjust path to your project layout

// ─── tiny helpers ────────────────────────────────────────────────────────────

const STOP_WORDS = new Set([
  'a','an','the','and','or','but','in','on','at','to','for','of','with',
  'is','are','was','were','be','been','being','have','has','had','do','does',
  'did','will','would','could','should','may','might','shall','can','need',
  'this','that','these','those','i','we','you','he','she','it','they',
  'my','our','your','his','her','its','their','me','us','him','them',
  'what','when','where','who','how','why','which','about','from','by',
  'as','if','then','so','not','no','nor','up','out','there','here',
]);

/**
 * Tokenise a string into lower-cased, stop-word-filtered words.
 * Returns an array of unique tokens.
 */
function tokenise(text = '') {
  return [
    ...new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')   // keep hyphens (e.g. "google-meet")
        .split(/\s+/)
        .filter(w => w.length > 2 && !STOP_WORDS.has(w))
    ),
  ];
}

/**
 * Extract consecutive 2-word phrases (bigrams) from a piece of text.
 * Bigrams are powerful because email senders naturally write the event name
 * as a phrase, not isolated words.
 */
function extractBigrams(text = '') {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1);

  const bigrams = [];
  for (let i = 0; i < words.length - 1; i++) {
    bigrams.push(`${words[i]} ${words[i + 1]}`);
  }
  return [...new Set(bigrams)];
}

/**
 * Produce several human-readable date strings for a Date object so that
 * however the sender writes the date ("March 15", "15 Mar", "03/15/2025",
 * "15th March 2025") there is at least one matching token.
 */
function dateVariants(date) {
  if (!date) return [];
  const d = new Date(date);
  if (isNaN(d)) return [];

  const day   = d.getDate();
  const month = d.toLocaleString('en-US', { month: 'long' });
  const monthShort = d.toLocaleString('en-US', { month: 'short' });
  const year  = d.getFullYear();
  const mm    = String(d.getMonth() + 1).padStart(2, '0');
  const dd    = String(day).padStart(2, '0');

  return [
    `${month} ${day}`,           // "March 15"
    `${day} ${month}`,           // "15 March"
    `${monthShort} ${day}`,      // "Mar 15"
    `${day} ${monthShort}`,      // "15 Mar"
    `${month} ${day} ${year}`,   // "March 15 2025"
    `${mm}/${dd}/${year}`,       // "03/15/2025"
    `${dd}/${mm}/${year}`,       // "15/03/2025"
    `${year}-${mm}-${dd}`,       // "2025-03-15" (ISO-ish)
    `${monthShort} ${year}`,     // "Mar 2025" (month-level reference)
    `${month} ${year}`,          // "March 2025"
  ].map(s => s.toLowerCase());
}

/**
 * Build a relative time label ("this weekend", "next month", "upcoming",
 * "past event") that senders might use when they don't mention a date.
 */
function relativeTimeLabel(date) {
  if (!date) return [];
  const now  = new Date();
  const diff = date - now;                      // milliseconds
  const days = diff / 86_400_000;

  const labels = [];
  if (diff < 0)                 labels.push('past event', 'already happened');
  if (diff > 0)                 labels.push('upcoming', 'future event');
  if (days >= 0 && days <= 2)   labels.push('today', 'tomorrow', 'this event');
  if (days > 2 && days <= 7)    labels.push('this week', 'this weekend');
  if (days > 7 && days <= 14)   labels.push('next week');
  if (days > 14 && days <= 31)  labels.push('this month', 'next few weeks');
  if (days > 31 && days <= 62)  labels.push('next month');

  return labels;
}

// ─── main extractor ──────────────────────────────────────────────────────────

/**
 * generateEventKeywordContext
 *
 * Takes a populated Mongoose Event document (or plain object from .lean())
 * and returns a structured EventKeywordContext.
 *
 * @param  {Object}  event   - Mongoose Event document or lean object
 * @returns {EventKeywordContext}
 */
export function generateEventKeywordContext(event) {
  const ctx = {
    eventId:   event._id?.toString(),
    updatedAt: new Date().toISOString(),

    // ── Tier 1 · EXACT IDENTIFIERS ──────────────────────────────────────────
    // These should be treated as near-certain matches if found verbatim in
    // an email body / subject line.
    exact: {
      slug:       event.seo?.slug ?? null,
      name:       event.basicInfo?.name ?? null,
      metaTitle:  event.seo?.metaTitle ?? null,
      // Normalised lowercased name for case-insensitive comparison
      nameLower:  (event.basicInfo?.name ?? '').toLowerCase().trim(),
    },

    // ── Tier 2 · TEMPORAL SIGNALS ────────────────────────────────────────────
    // Date strings in many formats + relative labels.
    temporal: {
      dateVariants:    dateVariants(event.basicInfo?.date),
      endDateVariants: dateVariants(event.basicInfo?.endDate),
      relativeLabels:  relativeTimeLabel(event.basicInfo?.date),
      timezone:        event.basicInfo?.timezone ?? null,
      isRecurring:     event.recurring?.isRecurring ?? false,
      recurrenceLabel: (() => {
        if (!event.recurring?.isRecurring) return null;
        const p = event.recurring.repeatPattern;
        return p === 'custom' ? 'custom schedule' : `${p} event`;
      })(),
    },

    // ── Tier 3 · SPATIAL SIGNALS ─────────────────────────────────────────────
    // Venue / city / country / online platform — senders almost always
    // mention WHERE the event is when asking about it.
    spatial: {
      locationType: event.location?.type ?? null,           // offline|online|hybrid

      // Physical venue fields (populated ref OR customVenue fallback)
      venueName:   event.location?.venue?.name
                ?? event.location?.customVenue?.name
                ?? null,
      address:     event.location?.customVenue?.address ?? null,
      city:        event.location?.customVenue?.city ?? null,
      state:       event.location?.customVenue?.state ?? null,
      country:     event.location?.customVenue?.country ?? null,

      // Online platform keywords
      onlinePlatform:  event.location?.onlineEvent?.platform ?? null,
      onlinePlatformTokens: event.location?.onlineEvent?.platform
        ? tokenise(event.location.onlineEvent.platform)
        : [],

      // Aggregated spatial tokens for quick bag-of-words matching
      spatialTokens: tokenise([
        event.location?.venue?.name,
        event.location?.customVenue?.name,
        event.location?.customVenue?.address,
        event.location?.customVenue?.city,
        event.location?.customVenue?.state,
        event.location?.customVenue?.country,
        event.location?.onlineEvent?.platform,
        event.location?.onlineEvent?.meetingId,
      ].filter(Boolean).join(' ')),
    },

    // ── Tier 4 · TOPICAL SIGNALS ─────────────────────────────────────────────
    // Category, tags, SEO keywords, description tokens & bigrams.
    // These are weaker individually but together build a strong fingerprint.
    topical: {
      category:       event.basicInfo?.category ?? null,
      tags:           (event.basicInfo?.tags ?? []).map(t => t.toLowerCase()),
      seoKeywords:    (event.seo?.metaKeywords ?? []).map(k => k.toLowerCase()),

      // Unigram tokens from name + short description + full description
      nameTokens:        tokenise(event.basicInfo?.name),
      shortDescTokens:   tokenise(event.basicInfo?.shortDescription),
      descTokens:        tokenise(event.basicInfo?.description),

      // Bigrams extracted from the event name (highest-value phrase signals)
      nameBigrams:       extractBigrams(event.basicInfo?.name),
      descBigrams:       extractBigrams(event.basicInfo?.shortDescription ?? ''),

      // Merged, deduplicated token bag for single-pass matching
      allTopicalTokens: [
        ...new Set([
          ...tokenise(event.basicInfo?.name),
          ...tokenise(event.basicInfo?.shortDescription),
          ...(event.basicInfo?.tags ?? []).map(t => t.toLowerCase()),
          ...(event.seo?.metaKeywords ?? []),
        ]),
      ],
    },

    // ── Tier 5 · STRUCTURAL SIGNALS ──────────────────────────────────────────
    // Status, visibility, ticket/capacity state, features enabled.
    // Useful when an email asks "my ticket for the cancelled event" or
    // "the free event next week" — this disambiguates among temporal matches.
    structural: {
      status:          event.basicInfo?.status ?? null,
      isPublic:        event.visibility?.isPublic ?? true,
      requiresApproval:event.visibility?.requiresApproval ?? false,
      isFeatured:      event.isFeatured ?? false,
      hasCapacityLimit: !!event.capacity?.total,
      capacityTotal:   event.capacity?.total ?? null,
      capacityRemaining: event.capacity?.remaining ?? null,
      isSoldOut:       event.capacity?.total > 0 &&
                       (event.capacity?.remaining ?? event.capacity?.total) <= 0,
      promotionEnabled: event.promotion?.enabled ?? false,
    },
  };

  return ctx;
}

// ─── batch processor ─────────────────────────────────────────────────────────

/**
 * buildContextIndex
 *
 * Fetches all (or a filtered set of) events from MongoDB and returns an array
 * of EventKeywordContext objects — one per event.
 *
 * Call this once at startup (or on a schedule) and cache the result.
 * Re-run whenever events are created / updated.
 *
 * @param  {Object}  filter    - Optional Mongoose query filter
 *                              (default: all published events)
 * @param  {Object}  options
 * @param  {boolean} options.lean   - Use .lean() for faster, plain-object results
 *                                    NOTE: virtual properties won't be available
 * @returns {Promise<EventKeywordContext[]>}
 */
export async function buildContextIndex(
  filter = { 'basicInfo.status': 'published' },
  { lean = true } = {}
) {
  let query = Event.find(filter)
    // Populate the venue ref so we can pull its name into spatial signals
    .populate('location.venue', 'name address city state country');

  if (lean) query = query.lean({ virtuals: false });

  const events = await query.exec();
  return events.map(generateEventKeywordContext);
}

// ─── single-event refresh ─────────────────────────────────────────────────────

/**
 * refreshContextForEvent
 *
 * Regenerates the keyword context for a single event by its ID.
 * Use this in a post-save hook or webhook handler to keep an in-memory
 * or Redis-backed index up to date without a full re-index.
 *
 * @param  {string|ObjectId} eventId
 * @returns {Promise<EventKeywordContext|null>}
 */
export async function refreshContextForEvent(eventId) {
  const event = await Event.findById(eventId)
    .populate('location.venue', 'name address city state country')
    .lean({ virtuals: false });

  if (!event) return null;
  return generateEventKeywordContext(event);
}

// ─── JSDoc type definition (for IDE hints, no runtime cost) ──────────────────

/**
 * @typedef {Object} EventKeywordContext
 * @property {string}  eventId
 * @property {string}  updatedAt
 *
 * @property {Object}  exact
 * @property {string|null}  exact.slug
 * @property {string|null}  exact.name
 * @property {string|null}  exact.metaTitle
 * @property {string}       exact.nameLower
 *
 * @property {Object}   temporal
 * @property {string[]} temporal.dateVariants
 * @property {string[]} temporal.endDateVariants
 * @property {string[]} temporal.relativeLabels
 * @property {string|null}  temporal.timezone
 * @property {boolean}  temporal.isRecurring
 * @property {string|null}  temporal.recurrenceLabel
 *
 * @property {Object}   spatial
 * @property {string|null}  spatial.locationType
 * @property {string|null}  spatial.venueName
 * @property {string|null}  spatial.address
 * @property {string|null}  spatial.city
 * @property {string|null}  spatial.state
 * @property {string|null}  spatial.country
 * @property {string|null}  spatial.onlinePlatform
 * @property {string[]} spatial.onlinePlatformTokens
 * @property {string[]} spatial.spatialTokens
 *
 * @property {Object}   topical
 * @property {string|null}  topical.category
 * @property {string[]} topical.tags
 * @property {string[]} topical.seoKeywords
 * @property {string[]} topical.nameTokens
 * @property {string[]} topical.shortDescTokens
 * @property {string[]} topical.descTokens
 * @property {string[]} topical.nameBigrams
 * @property {string[]} topical.descBigrams
 * @property {string[]} topical.allTopicalTokens
 *
 * @property {Object}   structural
 * @property {string|null}  structural.status
 * @property {boolean}  structural.isPublic
 * @property {boolean}  structural.requiresApproval
 * @property {boolean}  structural.isFeatured
 * @property {boolean}  structural.hasCapacityLimit
 * @property {number|null}  structural.capacityTotal
 * @property {number|null}  structural.capacityRemaining
 * @property {boolean}  structural.isSoldOut
 * @property {boolean}  structural.promotionEnabled
 */