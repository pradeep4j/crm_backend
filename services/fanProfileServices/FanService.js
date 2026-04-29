import mongoose from 'mongoose';
import { FanProfile } from '../../models/fanProfile.js';
import { Ticket } from '../../models/ticketModel.js';
import TicketType from '../../models/TicketTypeModel.js';
import { mergeOp, softDeleteSecondaryOp, updateOp } from '../../utils/helpers/import.helper.js';
import { TixmojoPhpTickets } from '../../models/TixmojoPhpTickets.model.js';
import { VALID_GENDERS, VALID_SOURCES, VALID_STATUSES } from '../../types/enums.js';
import { migrate } from '../../scripts/migrateTixmojoPhp.js';
import { Tag } from '../../models/tag.model.js';
import { PlatformTicket } from '../../models/platfomTickets.model.js';
// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SORTABLE_FIELDS = new Set([
  'metrics.totalSpent',
  'metrics.totalOrders',
  'createdAt',
  'metrics.lastPurchaseAt',
  'metrics.engagementScore',
]);

const DEFAULT_SORT_FIELD = 'createdAt';
const DEFAULT_SORT_DIR   = -1;
const DEFAULT_PAGE       = 1;
const DEFAULT_LIMIT      = 20;
const MAX_LIMIT          = 100;
const MAX_BULK_IDS       = 500;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build the base filter that EVERY query must include.
 * Enforces multi-tenant isolation and soft-delete exclusion.
 */
function baseFilter(organizationId) {
    const objectId = new mongoose.Types.ObjectId(organizationId);

    console.log('Converted ObjectId:', objectId, typeof objectId);

    return {
        organizationId: objectId,
        deletedAt: null,
    };
}

/**
 * Safely parse pagination params.
 */
function parsePagination(rawPage, rawLimit) {
  const page  = Math.max(1, parseInt(rawPage, 10)  || DEFAULT_PAGE);
  const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(rawLimit, 10) || DEFAULT_LIMIT));
  return { page, limit, skip: (page - 1) * limit };
}

/**
 * Resolve sort stage — whitelist enforced.
 */
function parseSort(rawSortBy, rawSortDir) {
  const field = SORTABLE_FIELDS.has(rawSortBy) ? rawSortBy : DEFAULT_SORT_FIELD;
  const dir   = rawSortDir === 'asc' ? 1 : DEFAULT_SORT_DIR;
  return { [field]: dir };
}

function normalizeName(name) {
  return name?.toLowerCase().replace(/[^a-z\s]/g, '').trim();
}

function nameSimilarity(name1, name2) {
  if (!name1 || !name2) return 0;

  const n1 = normalizeName(name1);
  const n2 = normalizeName(name2);

  if (n1 === n2) return 1;

  const parts1 = n1.split(" ");
  const parts2 = n2.split(" ");

  const intersection = parts1.filter(p => parts2.includes(p));
  return intersection.length / Math.max(parts1.length, parts2.length);
}

// ---------------------------------------------------------------------------
// 1. Contact List  (GET /fans)
// ---------------------------------------------------------------------------
export async function listFans(organizationId, query = {}) {
  const {
    // Filters
    tagValues,   // string | string[]  — replaces the old `tags` param
    tagMode,     // 'and' (intersection, default) | 'or' (union)
    source,
    emailOptIn,
    smsOptIn,
    minSpend,
    maxSpend,
    city,
    country,
    search,
    category,
    // Sort
    sortBy,
    sortDir,
    // Pagination
    page: rawPage,
    limit: rawLimit,
  } = query;

  const filter = baseFilter(organizationId);

  // ── Text search ───────────────────────────────────────────────────────────
  if (search?.trim()) {
    filter.$or = [
      { displayName: { $regex: search.trim(), $options: 'i' } },
      { email:       { $regex: search.trim(), $options: 'i' } },
    ];
  }

  // ── Tag filter ────────────────────────────────────────────────────────────
  // tagValues: comma-separated string or array of tag value strings
  // tagMode:   'and' → fan must have ALL supplied tags  ($all,  intersection)
  //            'or'  → fan must have ANY supplied tag   ($in,   union)
  if (tagValues) {
    const tagArray = (Array.isArray(tagValues) ? tagValues : tagValues.split(','))
      .map(t => t.trim().toLowerCase())
      .filter(Boolean);

    if (tagArray.length) {
      filter.tags = tagMode === 'or'
        ? { $in:  tagArray }   // union
        : { $all: tagArray };  // intersection (default)
    }
  }

  // ── Source ────────────────────────────────────────────────────────────────
  if (source) filter.source = source.toLowerCase();

  // ── Status / category ─────────────────────────────────────────────────────
  if (category) {
    const statusArray = (Array.isArray(category) ? category : category.split(','))
      .map(s => s.trim())
      .filter(Boolean);
    if (statusArray.length) filter.status = { $in: statusArray };
  }

  // ── Consent ───────────────────────────────────────────────────────────────
  if (emailOptIn !== undefined) filter['consent.emailOptIn'] = emailOptIn === 'true' || emailOptIn === true;
  if (smsOptIn   !== undefined) filter['consent.smsOptIn']   = smsOptIn   === 'true' || smsOptIn   === true;

  // ── Spend range ───────────────────────────────────────────────────────────
  if (minSpend !== undefined || maxSpend !== undefined) {
    filter['metrics.totalSpent'] = {};
    if (minSpend !== undefined) filter['metrics.totalSpent'].$gte = parseFloat(minSpend);
    if (maxSpend !== undefined) filter['metrics.totalSpent'].$lte = parseFloat(maxSpend);
  }

  // ── Location ──────────────────────────────────────────────────────────────
  if (city)    filter.city    = city;
  if (country) filter.country = country;

  // ── Pagination & sort ─────────────────────────────────────────────────────
  const { page, limit, skip } = parsePagination(rawPage, rawLimit);
  const sort = parseSort(sortBy, sortDir);

  // ── Projection: CRM table columns only ───────────────────────────────────
  const projection = {
    organizationId:       0,
    customFields:      0,
    notes:             0,
    attendedTicketIds: 0,
    __v:               0,
  };

  // ── Parallel count + fetch ────────────────────────────────────────────────
  const [fans, total] = await Promise.all([
    FanProfile
      .find(filter, projection)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .lean(),
    FanProfile.countDocuments(filter),
  ]);

  return {
    data: fans,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Tag Management
// ---------------------------------------------------------------------------

/**
 * Add a single tag to a fan. No-op if the tag already exists ($addToSet).
 */
export async function addTag(organizationId, fanProfileId, tag) {
  console.log('Adding tag service: ', fanProfileId, tag);
  const profile = await FanProfile.findOneAndUpdate(
    { _id: fanProfileId, ...baseFilter(organizationId) },
    { $addToSet: { tags: tag.trim().toLowerCase() } },
    { new: true, projection: { tags: 1 } }
  ).lean();

  if (!profile) throw Object.assign(new Error('FanProfile not found'), { status: 404 });
  return profile;
}

/**
 * Remove a single tag from a fan.
 */
export async function removeTag(organizationId, fanProfileId, tag) {
  const profile = await FanProfile.findOneAndUpdate(
    { _id: fanProfileId, ...baseFilter(organizationId) },
    { $pull: { tags: tag.trim().toLowerCase() } },
    { new: true, projection: { tags: 1 } }
  ).lean();

  console.log("fan: ", profile, tag);

  if (!profile) throw Object.assign(new Error('FanProfile not found'), { status: 404 });
  return profile;
}

/**
 * Bulk-tag up to MAX_BULK_IDS fans in a single bulkWrite.
 *
 * mode = 'add'    → $addToSet (safe, idempotent)
 * mode = 'remove' → $pull
 *
 * Uses bulkWrite with ordered:false so one failure doesn't abort the batch.
 * Returns counts of matched / modified for the caller to surface.
 */
export async function bulkTag(organizationId, { fanProfileIds, tag, mode = 'add' }) {
  console.log('Bulk tag service: ', fanProfileIds, tag, mode);

  if (!fanProfileIds?.length) throw Object.assign(new Error('fanProfileIds required'), { status: 400 });
  if (fanProfileIds.length > MAX_BULK_IDS)
    throw Object.assign(new Error(`Bulk limit is ${MAX_BULK_IDS} profiles per request`), { status: 400 });
  if (!tag?.trim()) throw Object.assign(new Error('tag required'), { status: 400 });
  if (!['add', 'remove'].includes(mode))
    throw Object.assign(new Error("mode must be 'add' or 'remove'"), { status: 400 });

  const normalizedTag = tag.trim().toLowerCase();
  const orgId         = new mongoose.Types.ObjectId(organizationId);

  const update = mode === 'add'
    ? { $addToSet: { tags: normalizedTag } }
    : { $pull:     { tags: normalizedTag } };

  const ops = fanProfileIds.map(id => ({
    updateOne: {
      filter: { _id: new mongoose.Types.ObjectId(id), organizationId: orgId, isDeleted: false },
      update,
    },
  }));

  const result = await FanProfile.bulkWrite(ops, { ordered: false });

  return {
    matched:  result.matchedCount,
    modified: result.modifiedCount,
  };
}

// ---------------------------------------------------------------------------
// 3. Notes Management
// ---------------------------------------------------------------------------

/**
 * Append a note to a fan's notes array.
 * Notes are append-only — never edited or deleted (audit trail).
 */
export async function addNote(organizationId, fanProfileId, content) {
  if (!content?.trim()) throw Object.assign(new Error('Note content required'), { status: 400 });

  const note    = { content: content.trim(), createdAt: new Date() };
  const profile = await FanProfile.findOneAndUpdate(
    { _id: fanProfileId, ...baseFilter(organizationId) },
    { $push: { notes: note } },
    { new: true, projection: { notes: 1 } }
  ).lean();

  if (!profile) throw Object.assign(new Error('FanProfile not found'), { status: 404 });

  // Return only the new note (last element) to keep payload small
  return profile.notes[profile.notes.length - 1];
}

// ---------------------------------------------------------------------------
// 4. Consent Updates
// ---------------------------------------------------------------------------

/**
 * Update opt-in consent flags safely.
 *
 * Rules:
 *  - Only updates fields explicitly passed (partial update safe).
 *  - Records consentedAt timestamp whenever any flag changes.
 *  - Never sets a field to undefined (strips unknown keys).
 */
export async function updateConsent(organizationId, fanProfileId, { emailOptIn, smsOptIn }) {
  const hasEmail = emailOptIn !== undefined;
  const hasSms   = smsOptIn   !== undefined;

  if (!hasEmail && !hasSms)
    throw Object.assign(new Error('Provide at least one of emailOptIn or smsOptIn'), { status: 400 });

  const $set = { 'consent.consentedAt': new Date() };
  if (hasEmail) $set['consent.emailOptIn'] = Boolean(emailOptIn);
  if (hasSms)   $set['consent.smsOptIn']   = Boolean(smsOptIn);

  const profile = await FanProfile.findOneAndUpdate(
    { _id: fanProfileId, ...baseFilter(organizationId) },
    { $set },
    { new: true, projection: { consent: 1 } }
  ).lean();

  if (!profile) throw Object.assign(new Error('FanProfile not found'), { status: 404 });
  return profile.consent;
}

// export const getFanDetails = async (organizationId, fanProfileId) => {
//   const fan = await FanProfile.findOne({
//     _id: fanProfileId,
//     organizationId
//   });

//   // console.log("fan details: ", organizationId, typeof organizationId, fanProfileId, typeof fanProfileId);

//   if (!fan) {
//     const error = new Error('Fan not found');
//     error.statusCode = 404;
//     throw error;
//   }


//   // Fetch tickets by attendee email
//   const bookings = await TixmojoPhpTickets.find({
//     contact_id: fan._id
//   }).sort({ date: -1 });

//   // Flatten tickets
//   const allTickets = bookings.flatMap(b =>
//     b.tickets.map(t => ({
//       ...t.toObject(),
//       event: b.event,
//       date: b.date,
//       amount: b.amount
//     }))
//   );

//   // ----------- Aggregated Stats -------------
//   const stats = {
//     totalTickets: allTickets.length,

//     paidTickets: allTickets.length, // assuming all imported are paid

//     scannedTickets: allTickets.filter(t => t.scan_status === 1).length, // only if you store it

//     cancelledTickets: allTickets.filter(t => t.status === 0).length, // refunded = 0

//     totalRevenue: bookings.reduce((sum, b) => sum + (b.amount?.total || 0), 0)
//   };

//   return {
//     fan,
//     tickets: allTickets,
//     stats
//   };
// };

export const getFanDetails = async (organizationId, fanProfileId) => {
  // ── 1. Fetch Fan Profile ────────────────────────────────────────────────
  const fan = await FanProfile.findOne({
    _id: fanProfileId,
    organizationId
  });

  if (!fan) {
    const error = new Error('Fan not found');
    error.statusCode = 404;
    throw error;
  }

  // ── 2. Fetch Legacy Tickets (PHP Data) ──────────────────────────────────
  const legacyBookings = await TixmojoPhpTickets.find({
    contact_id: fan._id
  }).lean();

  // Flatten legacy tickets exactly as the frontend expects
  const legacyTickets = legacyBookings.flatMap(b =>
    b.tickets.map(t => ({
      ...t, // Contains ticket_id, label, status (1/0), scan_status, total
      event: b.event,
      date: b.date,
      amount: b.amount,
      booking_code: b.booking_code,
      source: b.source || "legacy_mysql"
    }))
  );

  // ── 3. Fetch New Platform Tickets (Eventbrite, etc.) ────────────────────
  const newPlatformTickets = await PlatformTicket.find({
    contact_id: fan._id
  })
    .populate("eventId", "name dates.startUtc") // Pull event name and date
    .lean();

  // Map new tickets into the exact shape of the legacy flattened tickets
  const platformTickets = newPlatformTickets.map(t => ({
    ticket_id: t.externalAttendeeId || t._id.toString(), 
    label: t.ticketClass || "General Admission",
    
    // Map Mongoose enum ("active"/"refunded") to legacy numbers (1/0)
    status: t.status === "active" ? 1 : 0, 
    scan_status: !!t.scanStatus, 
    total: 1, // Each PlatformTicket represents exactly 1 attendee
    
    event: {
      id: t.eventId?._id?.toString(),
      name: t.eventId?.name || "Unknown Event"
    },
    date: t.eventId?.dates?.startUtc || t.createdAt,
    
    // Fallbacks for missing financial data in the simplified schema
    amount: { total: 0 }, 
    booking_code: t.externalOrderId || "N/A",
    source: t.platform // "eventbrite", "allevents", etc.
  }));

  // ── 4. Combine and Sort ─────────────────────────────────────────────────
  const allTickets = [...legacyTickets, ...platformTickets];

  // Sort by date descending (newest first)
  allTickets.sort((a, b) => new Date(b.date) - new Date(a.date));

  // ── 5. Aggregated Stats ─────────────────────────────────────────────────
  const stats = {
    totalTickets: allTickets.length,
    paidTickets: allTickets.length, 
    
    // Use truthy check here in case Mongoose parses it as boolean `true` 
    // instead of integer `1`
    scannedTickets: allTickets.filter(t => t.scan_status == true || t.scan_status === 1).length,
    
    // Refunded = 0
    cancelledTickets: allTickets.filter(t => t.status === 0).length, 

    // Sum revenue strictly from legacy bookings (since new tickets don't track price yet)
    totalRevenue: legacyBookings.reduce((sum, b) => sum + (b.amount?.total || 0), 0)
  };

  return {
    fan,
    tickets: allTickets,
    stats
  };
};

export const importFansService = async (organizationId, fans, importTag) => {

  const summary = {
    created: 0,
    updated: 0,
    skipped: 0,
    errors: []
  };

  for (const rawFan of fans) {

    try {

      const email = rawFan.email?.toLowerCase().trim();
      const phone = rawFan.phone?.trim();
      const displayName = rawFan.displayName?.trim();

      if (!email && !phone) {
        summary.skipped++;
        continue;
      }

      const allowedFields = {
        displayName,
        dob: rawFan.dob,
        gender: rawFan.gender.toLowerCase(),
        consent: rawFan.consent,
        source: ''
      };

      // Add this under the CUSTOM FIELD MERGE section
      // LOCATION MERGE
      if (rawFan.location) {
        const newLocations = Array.isArray(rawFan.location) ? rawFan.location : [rawFan.location];
        const existingLocations = existingFan.location || [];

        const normalize = (str) => (str ? str.trim().toLowerCase() : '');

        // Keep track of whether we added a new primary location during this import
        let newPrimaryAssigned = false;

        for (const newLoc of newLocations) {
          const nCity = normalize(newLoc.city);
          const nState = normalize(newLoc.state);
          const nCountry = normalize(newLoc.country);

          if (!nCity && !nState && !nCountry) continue;

          let isMerged = false;

          for (const extLoc of existingLocations) {
            const eCity = normalize(extLoc.city);
            const eState = normalize(extLoc.state);
            const eCountry = normalize(extLoc.country);

            const hasCountryConflict = eCountry && nCountry && eCountry !== nCountry;
            const hasStateConflict = eState && nState && eState !== nState;
            const hasCityConflict = eCity && nCity && eCity !== nCity;

            if (hasCountryConflict || hasStateConflict || hasCityConflict) {
              continue; 
            }

            // Upgrade existing
            if (!extLoc.city && newLoc.city) extLoc.city = newLoc.city;
            if (!extLoc.state && newLoc.state) extLoc.state = newLoc.state;
            if (!extLoc.country && newLoc.country) extLoc.country = newLoc.country;
            
            if (newLoc.isPrimary) {
              extLoc.isPrimary = true;
              newPrimaryAssigned = true;
            }

            isMerged = true;
            break; 
          }

          if (!isMerged) {
            if (newLoc.isPrimary) newPrimaryAssigned = true;
            existingLocations.push(newLoc);
          }
        }

        // CLEANUP: If a new primary was set, strip the flag from all older locations
        if (newPrimaryAssigned) {
          // Find the last item marked primary (the newest one)
          const primaryIndex = existingLocations.findLastIndex(loc => loc.isPrimary);
          existingLocations.forEach((loc, idx) => {
            loc.isPrimary = (idx === primaryIndex);
          });
        }

        existingFan.location = existingLocations;
      }

      // =========================
      // 1️⃣ HIGH CONFIDENCE MATCH
      // =========================
      let existingFan = null;

      if (email) {
        existingFan = await FanProfile.findOne({
          organizationId,
          deletedAt: null,
          $or: [
            { email },
            { emails: email }
          ]
        });
      }

      // =========================
      // 2️⃣ MEDIUM CONFIDENCE MATCH
      // =========================
      if (!existingFan && phone) {

        const phoneMatches = await FanProfile.find({
          organizationId,
          deletedAt: null,
          $or: [
            { phone },
            { phones: phone }
          ]
        });

        for (const candidate of phoneMatches) {

          const similarity = nameSimilarity(displayName, candidate.displayName);

          if (similarity >= 0.5) {
            existingFan = candidate;
            break;
          }
        }
      }

      // =========================
      // MERGE EXISTING FAN
      // =========================
      if (existingFan) {

        Object.entries(allowedFields).forEach(([key, value]) => {
          if (value !== undefined) {
            existingFan[key] = value;
          }
        });

        // EMAIL MERGE
        if (email) {

          if (!existingFan.email) {
            existingFan.email = email;
          }

          if (existingFan.email !== email) {
            existingFan.emails = [
              ...new Set([...(existingFan.emails || []), email])
            ];
          }

        }

        // PHONE MERGE
        if (phone) {

          if (!existingFan.phone) {
            existingFan.phone = phone;
          }

          if (existingFan.phone !== phone) {
            existingFan.phones = [
              ...new Set([...(existingFan.phones || []), phone])
            ];
          }

        }

        // TAG MERGE
        if (rawFan.tags?.length || importTag) {
          existingFan.tags = [
            ...new Set([
              ...(existingFan.tags || []),
              ...(rawFan.tags || []),
              ...(importTag ? [importTag] : [])
            ])
          ];
        }

        // CUSTOM FIELD MERGE
        if (rawFan.customFields) {
          existingFan.customFields = {
            ...(existingFan.customFields || {}),
            ...rawFan.customFields
          };
        }

        await existingFan.save();
        summary.updated++;

      }

      // =========================
      // 3️⃣ LOW CONFIDENCE MATCH
      // =========================
      else {

        let tags = [
          ...(rawFan.tags || []),
          ...(importTag ? [importTag] : [])
        ];

        if (phone) {

          const phoneConflict = await FanProfile.findOne({
            organizationId,
            deletedAt: null,
            $or: [
              { phone },
              { phones: phone }
            ]
          });

          if (phoneConflict) {
            tags.push("possible_duplicate");
          }
        }

        await FanProfile.create({
          organizationId,
          userId: null,
          email: email || undefined,
          emails: email ? [email] : [],
          phone: phone || undefined,
          phones: phone ? [phone] : [],
          status: 'new_lead',
          ...allowedFields,
          tags,
          customFields: rawFan.customFields || {},
          source: 'manual'
        });

        summary.created++;

      }

    } catch (err) {

      summary.errors.push({
        email: rawFan.email,
        phone: rawFan.phone,
        message: err.message
      });

    }

  }

  return summary;

};

export const importZohoFansService = async (
  organizationId,
  fans,
  importTag
) => {
  if (!fans.length) return { created: 0, updated: 0 };

  // 🔥 STEP 1: extract identities
  const emails = fans.map(f => f.email).filter(Boolean);
  const phones = fans.map(f => f.phone).filter(Boolean);

  // 🔥 STEP 2: fetch existing in ONE query
  const existing = await FanProfile.find({
    organizationId,
    deletedAt: null,
    $or: [
      { email: { $in: emails } },
      { phone: { $in: phones } },
      { emails: { $in: emails } },
      { phones: { $in: phones } },
    ],
  }).lean();

  // 🔥 STEP 3: build lookup maps
  const emailMap = new Map();
  const phoneMap = new Map();

  existing.forEach(c => {
    if (c.email) emailMap.set(c.email, c);
    c.emails?.forEach(e => emailMap.set(e, c));

    if (c.phone) phoneMap.set(c.phone, c);
    c.phones?.forEach(p => phoneMap.set(p, c));
  });

  const bulkOps = [];
  let created = 0;
  let updated = 0;
  let merged = 0;

  // 🔥 STEP 4: process in memory
  for (const fan of fans) {
    const contactByEmail = fan.email
      ? emailMap.get(fan.email)
      : null;

    const contactByPhone = fan.phone
      ? phoneMap.get(fan.phone)
      : null;

    // ✅ CASE 1: both same
    if (
      contactByEmail &&
      contactByPhone &&
      contactByEmail._id.equals(contactByPhone._id)
    ) {
      bulkOps.push(updateOp(contactByEmail, fan));
      updated++;
    }

    // ✅ CASE 2: email match
    else if (contactByEmail && !contactByPhone) {
      bulkOps.push(updateOp(contactByEmail, fan));
      updated++;
    }

    // ✅ CASE 3: phone match
    else if (!contactByEmail && contactByPhone) {
      bulkOps.push(updateOp(contactByPhone, fan));
      updated++;
    }

    // 🚨 CASE 4: conflict → MERGE
    else if (
      contactByEmail &&
      contactByPhone &&
      !contactByEmail._id.equals(contactByPhone._id)
    ) {
      const primary = contactByEmail;
      const secondary = contactByPhone;

      bulkOps.push(mergeOp(primary, secondary, fan));
      bulkOps.push(softDeleteSecondaryOp(secondary));
      merged++;

      emailMap.set(primary.email, primary);
      phoneMap.set(primary.phone, primary);
    }

    // ✅ CASE 5: new
    else {
      bulkOps.push({
        insertOne: {
          document: {
            ...fan,
            organizationId,
          },
        },
      });
      created++;
    }
  }

  // 🔥 STEP 5: execute bulk
  if (bulkOps.length) {
    await FanProfile.bulkWrite(bulkOps);
  }

  return { created, updated, merged };
};

/**
 * Updates a fan's demographic and location data
 */
export const updateProfile = async (organizationId, fanProfileId, updateData) => {
  const {
    displayName,
    email,
    phone,
    gender,
    dob,
    location,     // Array<{ city, state, country, isPrimary }> — from EditFanForm
    status,
    source,
    tags,
    emailOptIn,
    smsOptIn,
  } = updateData;
 
  const $set = { lastSyncedAt: new Date() };
  const $unset = {};
 
  // ── Scalar fields ────────────────────────────────────────────────────────
 
  if (displayName !== undefined) {
    const trimmed = displayName.trim();
    if (trimmed) $set.displayName = trimmed;
  }
 
  if (email !== undefined) {
    const trimmed = email.trim().toLowerCase();
    if (trimmed) {
      $set.email = trimmed;
      // Keep the emails array in sync — add if not already present
      $set['$addToSet_emails'] = trimmed; // handled via separate operator below
    } else {
      $unset.email = '';
    }
  }
 
  if (phone !== undefined) {
    const trimmed = phone.trim();
    if (trimmed) {
      $set.phone = trimmed;
    } else {
      $unset.phone = '';
    }
  }
 
  if (gender !== undefined) {
    const safe = gender.trim().toLowerCase();
    if (VALID_GENDERS.includes(safe)) $set.gender = safe;
  }
 
  if (dob !== undefined) {
    $set.dob = dob ? new Date(dob) : null;
  }
 
  if (status !== undefined && VALID_STATUSES.includes(status)) {
    $set.status = status;
  }
 
  if (source !== undefined && VALID_SOURCES.includes(source)) {
    $set.source = source;
  }
 
  // ── Tags (replace entirely) ───────────────────────────────────────────────
 
  if (Array.isArray(tags)) {
    $set.tags = tags.map(t => t.trim().toLowerCase()).filter(Boolean);
  }
 
  // ── Consent ───────────────────────────────────────────────────────────────
 
  if (typeof emailOptIn === 'boolean') $set['consent.emailOptIn'] = emailOptIn;
  if (typeof smsOptIn   === 'boolean') $set['consent.smsOptIn']   = smsOptIn;
 
  // ── Location array ────────────────────────────────────────────────────────
  // Replace the entire array. The frontend sends the final desired state,
  // including isPrimary flags and ordering. We filter out blank entries and
  // guarantee exactly one primary (first entry wins if none is marked).
 
  if (Array.isArray(location)) {
    const cleaned = location
      .filter(l => l.city?.trim() || l.state?.trim() || l.country?.trim())
      .map(l => ({
        city:      l.city?.trim()    || undefined,
        state:     l.state?.trim()   || undefined,
        country:   l.country?.trim() || undefined,
        isPrimary: !!l.isPrimary,
      }));
 
    // Enforce exactly one primary
    const hasPrimary = cleaned.some(l => l.isPrimary);
    if (!hasPrimary && cleaned.length) cleaned[0].isPrimary = true;
 
    // If more than one is marked primary somehow, keep only the first
    let foundPrimary = false;
    for (const loc of cleaned) {
      if (loc.isPrimary) {
        if (foundPrimary) loc.isPrimary = false;
        else foundPrimary = true;
      }
    }
 
    $set.location = cleaned;
  }
 
  // ── Build the final update document ──────────────────────────────────────
 
  const updateDoc = { $set };
  if (Object.keys($unset).length) updateDoc.$unset = $unset;
 
  // Sync email into the emails array without duplicates
  if ($set.email) {
    updateDoc.$addToSet = { emails: $set.email };
    delete $set['$addToSet_emails'];
  }
 
  const fan = await FanProfile.findOneAndUpdate(
    { _id: fanProfileId, organizationId, deletedAt: null },
    updateDoc,
    { new: true, runValidators: true }
  ).lean();
 
  if (!fan) {
    throw Object.assign(new Error('Fan profile not found'), { status: 404 });
  }
 
  return fan;
};

/**
 * Performs a soft delete on a fan profile
 */
export const deleteProfile = async (organizationId, fanProfileId) => {
  const fan = await FanProfile.findOneAndUpdate(
    { 
      _id: fanProfileId, 
      organizationId, 
      deletedAt: null // Only delete if not already deleted
    },
    { $set: { deletedAt: new Date() } },
    { new: true }
  ).lean();

  if (!fan) throw Object.assign(new Error('Fan profile not found or already deleted'), { status: 404 });

  return true;
};

export async function createFan(organizationId, fanData) {
  const {
    email,
    phone,
    displayName,
    gender,
    dob,
    location,       // { city, state, country }
    source,
    status,
    tags,
    emailOptIn,
    smsOptIn,
    notes,
  } = fanData;
 
  // ── 1. Sanitize identity fields ──────────────────────────────────────────
  const safeEmail = email ? email.trim().toLowerCase() : undefined;
  const safePhone = phone ? phone.trim() : undefined;
 
  if (!safeEmail && !safePhone) {
    throw Object.assign(
      new Error('An email or phone number is required to create a fan.'),
      { status: 400 }
    );
  }
 
  // ── 2. Duplicate check ───────────────────────────────────────────────────
  const queryOr = [];
  if (safeEmail) queryOr.push({ email: safeEmail }, { emails: safeEmail });
  if (safePhone) queryOr.push({ phone: safePhone }, { phones: safePhone });
 
  const existing = await FanProfile.findOne({
    organizationId,
    deletedAt: null,
    $or: queryOr,
  });
 
  if (existing) {
    throw Object.assign(
      new Error('A fan with this email or phone already exists.'),
      { status: 409 }
    );
  }
 
  // ── 3. Format location array ─────────────────────────────────────────────
  const formattedLocation = [];
  if (location && (location.city || location.state || location.country)) {
    formattedLocation.push({
      city:      location.city      ? location.city.trim()      : undefined,
      state:     location.state     ? location.state.trim()     : undefined,
      country:   location.country   ? location.country.trim()   : undefined,
      isPrimary: true,
    });
  }
 
  // ── 4. Validate gender against schema enum ───────────────────────────────
  const VALID_GENDERS = ['male', 'female', 'non-binary', 'other', 'prefer_not_to_say'];
  const safeGender = gender
    ? VALID_GENDERS.includes(gender.trim().toLowerCase())
      ? gender.trim().toLowerCase()
      : undefined
    : undefined;
 
  // ── 5. Validate status against schema enum ───────────────────────────────
  const VALID_STATUSES = [
    'new_lead', 'waitlisted', 'imported',
    'attempted_contact', 'contacted', 'in_communication',
    'nurturing', 'follow_up_scheduled', 'zoho_import',
    'interested', 'payment_pending', 'booked',
    'attended', 'no_show', 'refund_requested',
    'not_interested', 'unqualified', 'do_not_contact',
  ];
  const safeStatus = status && VALID_STATUSES.includes(status) ? status : 'new_lead';
 
  // ── 6. Validate source against schema enum ───────────────────────────────
  const VALID_SOURCES = [
    'ticket_purchase', 'presale_registration', 'competition',
    'waitlist', 'newsletter', 'import', 'manual', 'email', 'whatsapp',
  ];
  const safeSource = source && VALID_SOURCES.includes(source) ? source : 'manual';
 
  // ── 7. Build initial notes array ─────────────────────────────────────────
  const initialNotes = [];
  if (notes && notes.trim()) {
    initialNotes.push({ content: notes.trim(), createdAt: new Date() });
  }
 
  // ── 8. Resolve consent ───────────────────────────────────────────────────
  // emailOptIn defaults true for manual entries; smsOptIn defaults false.
  const resolvedEmailOptIn = typeof emailOptIn === 'boolean' ? emailOptIn : true;
  const resolvedSmsOptIn   = typeof smsOptIn   === 'boolean' ? smsOptIn   : false;

  const formattedTags = Array.isArray(tags) 
    ? tags.map(t => t.trim().toLowerCase()).filter(Boolean) 
    : [];
 
  // ── 9. Create the profile ────────────────────────────────────────────────
  const fan = await FanProfile.create({
    organizationId,
 
    // Identity
    email:  safeEmail,
    emails: safeEmail ? [safeEmail] : [],
    phone:  safePhone,
    phones: safePhone ? [safePhone] : [],
 
    // Core info
    displayName: displayName ? displayName.trim() : undefined,
    gender:      safeGender,
    dob:         dob ? new Date(dob) : undefined,
    location:    formattedLocation,
 
    // CRM metadata
    source: safeSource,
    status: safeStatus,
    tags:   Array.isArray(tags) ? tags.map(t => t.trim().toLowerCase()).filter(Boolean) : [],
 
    // Notes
    notes: initialNotes,
 
    // Consent
    consent: {
      emailOptIn:   resolvedEmailOptIn,
      smsOptIn:     resolvedSmsOptIn,
      consentedAt:  new Date(),
    },
 
    // Timestamps
    lastSyncedAt: new Date(),
  });

  if (formattedTags.length > 0) {
    const bulkOps = formattedTags.map(tagValue => ({
      updateOne: {
        filter: { organizationId, value: tagValue },
        update: {
          $setOnInsert: {
            organizationId,
            value: tagValue,
            label: tagValue, // Automatically uses the value as the default UI label
            tagType: "secondary" // Defaulting to general for individual fan tags
          }
        },
        upsert: true
      }
    }));

    // Executes all upserts simultaneously without blocking the event loop
    await Tag.bulkWrite(bulkOps);
  }

  setImmediate(async ()=>{
    await migrate(organizationId);
  })
 
  return fan;
}

export const mapLeadToFanProfile = (lead, userId) => {
  // Facebook returns field_data as [{ name, values: [string] }]
  const fields = {};
  for (const field of lead.field_data || []) {
    fields[field.name] = field.values?.[0] ?? null;
  }
 
  // Normalise common field name variants across different lead forms
  const fullName =
    fields['full_name'] ||
    [fields['first_name'], fields['last_name']].filter(Boolean).join(' ') ||
    null;
 
  const fanProfile = {
    // Core identity
    displayName:  fullName,
    email:        fields['email']        || null,
    phone:        fields['phone_number'] || fields['phone'] || null,
 
    // Source tracking
    source:       'facebook_lead_ad',
    status:       'new_lead',
 
    // Deduplication & traceability identifiers
    externalId:   lead.id,           // leadgen_id
    leadId:       lead.id,
    formId:       lead.form_id       || null,
    pageId:       lead.page_id       || null,
    campaignId:   lead.ad_id         || null,  // optional, present when ad data is available
 
    // Workspace ownership
    userId,
 
    // Raw fields preserved for future use
    rawFields:    fields,
 
    // Timestamps
    leadCreatedAt: lead.created_time ? new Date(lead.created_time) : null,
    createdAt:     new Date(),
    updatedAt:     new Date(),
  };
 
  return fanProfile;
};