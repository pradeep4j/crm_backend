import fs       from "fs";
import path     from "path";
import mongoose from "mongoose";

import { FanProfile } from "../../../models/fanProfile.js";
import CampaignLink from "../models/missingDataCampaigns.model.js";
import { 
  createFormToken, 
  verifyFormToken, 
  checkTokenUsage,
  markTokenAsUsed 
} from "../services/formToken.service.js";
import { enqueueCampaignLinks } from "../../../queues/MissingDataCampaign/formCampaign.queue.js";

const FORM_BASE_URL = process.env.FRONTEND_BASE_URL + '/prize';
const CAMPAIGN_ID   = process.env.DEFAULT_CAMPAIGN_ID;

const CATEGORY_LOCATION_MAP = {
    "adelaide":         {"city": "Adelaide",   "state": "South Australia",  "country": "Australia"},
    "brisbane":         {"city": "Brisbane",   "state": "Queensland",       "country": "Australia"},
    "melbourne":        {"city": "Melbourne",  "state": "Victoria",         "country": "Australia"},
    "melton":           {"city": "Melton",     "state": "Victoria",         "country": "Australia"},
    "melton south":     {"city": "Melton",     "state": "Victoria",         "country": "Australia"},
    "sydney":           {"city": "Sydney",     "state": "New South Wales",  "country": "Australia"},
    "perth":            {"city": "Perth",      "state": "Western Australia","country": "Australia"},
    "canberra":         {"city": "Canberra",   "state": "Australian Capital Territory", "country": "Australia"},
    "darwin":           {"city": "Darwin",     "state": "Northern Territory","country": "Australia"},
    "auckland":         {"city": "Auckland",   "state": "Auckland",         "country": "New Zealand"},
    "singapore":        {"city": "Singapore",  "state": "",                 "country": "Singapore"},
    "new south wales":  {"city": "",           "state": "New South Wales",  "country": "Australia"},
    "nsw":              {"city": "",           "state": "New South Wales",  "country": "Australia"},
    "queensland":       {"city": "",           "state": "Queensland",       "country": "Australia"},
    "pyrmont":          {"city": "Pyrmont",    "state": "New South Wales",  "country": "Australia"},
    "bc sydney":        {"city": "Sydney",     "state": "New South Wales",  "country": "Australia"},
    // Added Delhi Mappings
    "delhi":            {"city": "New Delhi",  "state": "Delhi",            "country": "India"},
    "new delhi":        {"city": "New Delhi",  "state": "Delhi",            "country": "India"}
};

/**
 * POST /api/forms/generate
 * Body: { fanId: string }
 *
 * Creates a signed form URL for a given fan.
 * Validates the fan exists before issuing a token.
 */

const MEDIUM_RESOLVERS = [
  {
    medium: 'whatsapp',
    resolver: (fan) => fan.phone || null,
  },
  // {
  //   medium: 'email',
  //   resolver: (fan) => fan.email || null,
  // },
];

function resolveMedium(fan) {
  for (const { medium, resolver } of MEDIUM_RESOLVERS) {
    const value = resolver(fan);
    if (value) return { medium, value };
  }
  return null; // both missing → caller will skip silently
}

// ─── Missing fields detector ──────────────────────────────────────────────────
const TRACKED_FIELDS = ['displayName', 'email', 'phone', 'dob', 'gender', 'location'];

function getMissingFields(fan) {
  return TRACKED_FIELDS.filter(field => {
    const val = fan[field];
    if (val === null || val === undefined || val === '') return true;
    if (Array.isArray(val) && val.length === 0) return true;
    return false;
  });
}

// ─── Controller ───────────────────────────────────────────────────────────────
// export async function generateFormUrl(req, res) {
//   try {
//     const organizationId = req.headers['x-organization-id'] || req.headers['organization-id'];
//     if (!organizationId) {
//       return res.status(400).json({ error: 'Organization ID is required in headers.' });
//     }

//     const campaign_id = CAMPAIGN_ID;
//     // if (!campaign_id) {
//     //   return res.status(500).json({ error: 'DEFAULT_CAMPAIGN_ID env var is not set.' });
//     // }

//     // Optional campaign metadata from body (for versioning / templates)
//     const { campaign_version, message_template_id } = req.body ?? {};

//     // 1. Fetch fans with incomplete profiles
//     const incompleteDataQuery = {
//       organizationId,
//       $or: [
//         { displayName: { $in: [null, ''] } }, { displayName: { $exists: false } },
//         { email:       { $in: [null, ''] } }, { email:       { $exists: false } },
//         { phone:       { $in: [null, ''] } }, { phone:       { $exists: false } },
//         { dob:         { $in: [null, ''] } }, { dob:         { $exists: false } },
//         { gender:      { $in: [null, ''] } }, { gender:      { $exists: false } },
//         { location: { $size: 0 } },
//         { location: { $in: [null] } },
//         { location: { $exists: false } },
//       ],
//     };

//     const fansToUpdate = await FanProfile.find(incompleteDataQuery).lean();

//     if (!fansToUpdate.length) {
//       return res.status(200).json({
//         message: 'All fans have complete profiles. No forms generated.',
//         counts: { created: 0, soft_deleted: 0 },
//       });
//     }

//     // 2. Find all existing active links for this campaign in one shot
//     const fanIds = fansToUpdate.map(f => f._id);

//     const existingActiveLinks = await CampaignLink.find({
//       campaign_id,
//       fan_id: { $in: fanIds },
//       status: { $nin: ['expired', 'failed', 'deleted'] },
//     })
//       .select('_id fan_id')
//       .lean();

//     // fan_id → existing link _id (for soft delete)
//     const existingLinkMap = new Map(
//       existingActiveLinks.map(l => [l.fan_id.toString(), l._id])
//     );

//     // 3. Classify fans — silently skip those with no reachable medium
//     const toProcess = [];

//     for (const fan of fansToUpdate) {
//       const resolved = resolveMedium(fan);
//       if (!resolved) continue; // silent skip
//       toProcess.push({ fan, resolved });
//     }

//     if (!toProcess.length) {
//       return res.status(200).json({
//         message: 'No fans with a reachable medium found.',
//         counts: { created: 0, soft_deleted: 0 },
//       });
//     }

//     // 4. Build bulk ops:
//     //    a) soft-delete existing active links
//     //    b) insert fresh links
//     const now         = new Date();
//     const softDeletes = [];
//     const inserts     = [];

//     for (const { fan, resolved } of toProcess) {
//       const fanIdStr = fan._id.toString();

//       // Soft-delete previous active link if one exists
//       if (existingLinkMap.has(fanIdStr)) {
//         softDeletes.push({
//           updateOne: {
//             filter: { _id: existingLinkMap.get(fanIdStr) },
//             update: {
//               $set: {
//                 status:    'deleted',
//                 updatedAt: now,
//               },
//             },
//           },
//         });
//       }

//       // Build fresh link
//       const missing_fields = getMissingFields(fan);
//       const token          = createFormToken(fan._id);
//       const payload        = verifyFormToken(token);
//       const expires_at     = new Date(payload.exp * 1000);
//       const link_token     = `${fan._id}-${Date.now()}`;

//       const recipient = {
//         phone:    resolved.medium === 'whatsapp' ? resolved.value : undefined,
//         email:    resolved.medium === 'email'    ? resolved.value : undefined,
//         whatsapp: resolved.medium === 'whatsapp' ? resolved.value : undefined,
//       };

//       inserts.push({
//         insertOne: {
//           document: {
//             campaign_id,
//             campaign_version,
//             message_template_id,
//             fan_id:             fan._id,
//             recipient,
//             missing_fields,
//             link_token,
//             jwt_token:          token,
//             expires_at,
//             medium:             resolved.medium,
//             delivery_status:    'queued',
//             status:             'pending',
//             reward_status:      'not_issued',
//             retry_count:        0,
//             failure_reason:     null,
//             sent_at:            null,
//             link_clicked_at:    null,
//             click_count:        0,
//             form_opened_at:     null,
//             form_submitted_at:  null,
//             submission_payload: null,
//             reward_issued_at:   null,
//             tickets:            [],
//             createdAt:          now,
//             updatedAt:          now,
//           },
//         },
//       });
//     }

//     // 5. Execute soft deletes first, then inserts — separately so a delete
//     //    failure doesn't silently swallow insert errors in the same batch.
//     let softDeletedCount = 0;
//     if (softDeletes.length) {
//       const deleteResult = await CampaignLink.bulkWrite(softDeletes, { ordered: false });
//       softDeletedCount   = deleteResult.modifiedCount;
//     }

//     let createdCount = 0;
//     if (inserts.length) {
//       const insertResult = await CampaignLink.bulkWrite(inserts, { ordered: false });
//       createdCount       = insertResult.insertedCount;
//     }

//     // 6. Queue Insert 

//     await enqueueCampaignLinks(inserts, organizationId);

//     // ─────────────────────────────────────────────────────────────────────────

//     return res.status(201).json({
//       message: `Generated ${createdCount} campaign links.`,
//       counts: {
//         created:      createdCount,
//         soft_deleted: softDeletedCount,
//       },
//     });

//   } catch (err) {
//     console.error('[generateFormUrl]', err);
//     return res.status(500).json({ error: 'Failed to generate form URLs.' });
//   }
// }

export async function generateFormUrl(req, res) {
  try {
    const organizationId = req.headers['x-organization-id'] || req.headers['organization-id'];
    if (!organizationId) {
      return res.status(400).json({ error: 'Organization ID is required in headers.' });
    }

    // if (!CAMPAIGN_ID) {
    //   return res.status(500).json({ error: 'DEFAULT_CAMPAIGN_ID env var is not set.' });
    // }
    const campaign_id = new mongoose.Types.ObjectId(CAMPAIGN_ID);

    // Optional campaign metadata and location filters from body
    // Expecting req.body.locationFilter to look like: { cities: ["sydney"], states: ["Victoria"] }
    const { campaign_version, message_template_id, locationFilter } = req.body ?? {};

    // 1. Fetch fans with incomplete profiles
    const incompleteDataQuery = {
      organizationId,
      $or: [
        { displayName: { $in: [null, ''] } }, { displayName: { $exists: false } },
        { email:       { $in: [null, ''] } }, { email:       { $exists: false } },
        { phone:       { $in: [null, ''] } }, { phone:       { $exists: false } },
        { dob:         { $in: [null, ''] } }, { dob:         { $exists: false } },
        { gender:      { $in: [null, ''] } }, { gender:      { $exists: false } },
        { location: { $size: 0 } },
        { location: { $in: [null] } },
        { location: { $exists: false } },
      ],
    };

    // --- Apply location filtering if present ---
    if (locationFilter && (locationFilter.cities?.length || locationFilter.states?.length)) {
      const locationConditions = [];

      // Map strings to case-insensitive regexes to ensure "sydney" matches "Sydney"
      if (locationFilter.cities?.length) {
        const cityRegexes = locationFilter.cities.map(city => new RegExp(`^${city}$`, 'i'));
        locationConditions.push({ 'location.city': { $in: cityRegexes } });
      }

      if (locationFilter.states?.length) {
        const stateRegexes = locationFilter.states.map(state => new RegExp(`^${state}$`, 'i'));
        locationConditions.push({ 'location.state': { $in: stateRegexes } });
      }

      // Add to query using $and so it combines with the existing missing fields $or
      incompleteDataQuery.$and = [{ $or: locationConditions }];
    }
    // ------------------------------------------------

    const fansToUpdate = await FanProfile.find(incompleteDataQuery).lean();

    if (!fansToUpdate.length) {
      return res.status(200).json({
        message: 'All fans have complete profiles or no fans match the location filters. No forms generated.',
        counts: { created: 0, soft_deleted: 0 },
      });
    }

    // 2. Find all existing active links for this campaign in one shot
    const fanIds = fansToUpdate.map(f => f._id);

    const existingActiveLinks = await CampaignLink.find({
      campaign_id,
      fan_id: { $in: fanIds },
      status: { $nin: ['expired', 'failed', 'deleted'] },
    })
      .select('_id fan_id')
      .lean();

    // fan_id → existing link _id (for soft delete)
    const existingLinkMap = new Map(
      existingActiveLinks.map(l => [l.fan_id.toString(), l._id])
    );

    // 3. Classify fans — silently skip those with no reachable medium
    const toProcess = [];

    for (const fan of fansToUpdate) {
      const resolved = resolveMedium(fan);
      if (!resolved) continue; // silent skip
      toProcess.push({ fan, resolved });
    }

    if (!toProcess.length) {
      return res.status(200).json({
        message: 'No fans with a reachable medium found.',
        counts: { created: 0, soft_deleted: 0 },
      });
    }

    // 4. Build bulk ops:
    //    a) soft-delete existing active links
    //    b) insert fresh links
    const now         = new Date();
    const softDeletes = [];
    const inserts     = [];

    for (const { fan, resolved } of toProcess) {
      const fanIdStr = fan._id.toString();

      // Soft-delete previous active link if one exists
      if (existingLinkMap.has(fanIdStr)) {
        softDeletes.push({
          updateOne: {
            filter: { _id: existingLinkMap.get(fanIdStr) },
            update: {
              $set: {
                status:     'deleted',
                deleted_at: now,
                updatedAt:  now,
              },
            },
          },
        });
      }

      // Build fresh link
      const missing_fields = getMissingFields(fan);
      const token          = createFormToken(fan._id);
      const payload        = verifyFormToken(token);
      const expires_at     = new Date(payload.exp * 1000);
      const link_token     = `${fan._id}-${Date.now()}`;

      const recipient = {
        phone:    resolved.medium === 'whatsapp' ? resolved.value : undefined,
        email:    resolved.medium === 'email'    ? resolved.value : undefined,
        whatsapp: resolved.medium === 'whatsapp' ? resolved.value : undefined,
      };

      inserts.push({
        insertOne: {
          document: {
            campaign_id,
            campaign_version,
            message_template_id,
            fan_id:             fan._id,
            recipient,
            missing_fields,
            link_token,
            jwt_token:          token,
            expires_at,
            medium:             resolved.medium,
            delivery_status:    'queued',
            status:             'pending',
            reward_status:      'not_issued',
            retry_count:        0,
            failure_reason:     null,
            sent_at:            null,
            link_clicked_at:    null,
            click_count:        0,
            form_opened_at:     null,
            form_submitted_at:  null,
            submission_payload: null,
            reward_issued_at:   null,
            tickets:            [],
            createdAt:          now,
            updatedAt:          now,
          },
        },
      });
    }

    // 5. Execute soft deletes first, then inserts — separately so a delete
    //    failure doesn't silently swallow insert errors in the same batch.
    let softDeletedCount = 0;
    if (softDeletes.length) {
      const deleteResult = await CampaignLink.bulkWrite(softDeletes, { ordered: false });
      softDeletedCount   = deleteResult.modifiedCount;
    }

    let createdCount = 0;
    if (inserts.length) {
      const insertResult = await CampaignLink.bulkWrite(inserts, { ordered: false });
      createdCount       = insertResult.insertedCount;
    }

    // 6. Queue Insert — pass plain documents, not bulkWrite op wrappers
    const insertedDocs = inserts.map(op => op.insertOne.document);
    await enqueueCampaignLinks(inserts, organizationId);

    // ─────────────────────────────────────────────────────────────────────────

    return res.status(201).json({
      message: `Generated ${createdCount} campaign links.`,
      counts: {
        created:      createdCount,
        soft_deleted: softDeletedCount,
      },
    });

  } catch (err) {
    console.error('[generateFormUrl]', err);
    return res.status(500).json({ error: 'Failed to generate form URLs.' });
  }
}


// export async function getAutofillData(req, res) {
//   try {
//     const { token } = req.body;
 
//     if (!token) {
//       return res.status(400).json({
//         error: "TOKEN_MISSING",
//         message: "No token provided.",
//       });
//     }
 
//     // 1. Verify and decode the token
//     let payload;
//     try {
//       payload = verifyFormToken(token);
//     } catch (err) {
//       const isExpired = err.name === "TokenExpiredError";
//       return res.status(401).json({
//         error: isExpired ? "TOKEN_EXPIRED" : "TOKEN_INVALID",
//         message: isExpired
//           ? "This form link has expired."
//           : "This form link is invalid.",
//       });
//     }
 
//     const fanId = payload.sub;
 
//     // 2. Fetch the fan document
//     const fan = await FanProfile.findById(fanId)
//       .select("displayName email phone location dob gender")
//       .lean();
 
//     if (!fan) {
//       return res.status(404).json({
//         error: "FAN_NOT_FOUND",
//         message: "This registration link is no longer valid.",
//       });
//     }
 
//     // 3. Return only what the form needs — nothing extra
//     return res.status(200).json({
//       autofill: {
//         name: fan.displayName ?? "",
//         email: fan.email ?? "",
//         phone: fan.phone ?? "",
//         // Safely checks the first element for a city, then state, then defaults to ""
//         location: fan.location?.[0]?.city || fan.location?.[0]?.state || "",
//         dob: fan.dob ? fan.dob.toISOString().split("T")[0] : "", // "YYYY-MM-DD" for <input type="date">
//         gender: fan.gender ?? "",
//       },
//     });
//   } catch (err) {
//     console.error("[getAutofillData]", err);
//     return res.status(500).json({
//       error: "SERVER_ERROR",
//       message: "Something went wrong. Please try again.",
//     });
//   }
// }

export async function getAutofillData(req, res) {
  try {
    const { token } = req.body;
 
    if (!token) {
      return res.status(400).json({
        error:   "TOKEN_MISSING",
        message: "No token provided.",
      });
    }
 
    // ── 1. Check if token has already been used ────────────────────────────
    const tokenUsage = await checkTokenUsage(token);
    if (tokenUsage) {
      return res.status(410).json({
        error:   "TOKEN_ALREADY_USED",
        message: "This form has already been completed. You cannot submit it again.",
        submittedAt: tokenUsage.used_at,
      });
    }
 
    // ── 2. Verify JWT ──────────────────────────────────────────────────────
    let payload;
    try {
      payload = verifyFormToken(token);
    } catch (err) {
      const isExpired = err.name === "TokenExpiredError";
      return res.status(401).json({
        error:   isExpired ? "TOKEN_EXPIRED" : "TOKEN_INVALID",
        message: isExpired
          ? "This form link has expired."
          : "This form link is invalid.",
      });
    }
 
    const fanId = payload.sub;
 
    // ── 3. Fetch the fan document ──────────────────────────────────────────
    const fan = await FanProfile.findById(fanId)
      .select("displayName email phone location dob gender")
      .lean();
 
    if (!fan) {
      return res.status(404).json({
        error:   "FAN_NOT_FOUND",
        message: "This registration link is no longer valid.",
      });
    }
 
    // ── 4. Return autofill data ────────────────────────────────────────────
    return res.status(200).json({
      autofill: {
        name:     fan.displayName ?? "",
        email:    fan.email ?? "",
        phone:    fan.phone ?? "",
        location: fan.location ?? "",
        dob:      fan.dob ? fan.dob.toISOString().split("T")[0] : "",
        gender:   fan.gender ?? "",
      },
    });
 
  } catch (err) {
    console.error("[getAutofillData]", err);
    return res.status(500).json({
      error:   "SERVER_ERROR",
      message: "Something went wrong. Please try again.",
    });
  }
}


// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

// Absolute path where the CSV lives. Override via env var if needed.
const CSV_PATH = process.env.SUBMISSIONS_CSV_PATH
  ?? path.resolve("data", "form_submissions.csv");

// CSV columns — order matters for the header row.
const CSV_COLUMNS = [
  "submittedAt",
  "fanId",
  "campaignId",
  "name",
  "email",
  "phone",
  "location",
  "dob",
  "gender",
  "partnerName",
  "eventId",
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Escape a single CSV cell value.
 * Wraps in quotes if the value contains a comma, quote, or newline.
 */
function csvCell(value) {
  const str = value == null ? "" : String(value);
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

/**
 * Append one row to the CSV, creating the file + header if it doesn't exist.
 * Uses a synchronous append so we don't need a lock for low-volume usage.
 * For high-throughput scenarios, swap this for a proper queue / stream.
 */
function appendToCsv(row) {
  const fileExists = fs.existsSync(CSV_PATH);

  // Ensure parent directory exists
  fs.mkdirSync(path.dirname(CSV_PATH), { recursive: true });

  const line = CSV_COLUMNS.map(col => csvCell(row[col])).join(",") + "\n";

  if (!fileExists) {
    const header = CSV_COLUMNS.join(",") + "\n";
    fs.writeFileSync(CSV_PATH, header + line, "utf8");
  } else {
    fs.appendFileSync(CSV_PATH, line, "utf8");
  }
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

/**
 * POST /api/forms/submit
 *
 * Body:
 * {
 *   token:       string,   // JWT issued by generateFormUrl
 *   name:        string,
 *   email:       string,
 *   phone:       string,
 *   location:    string,
 *   dob:         string,   // "YYYY-MM-DD"
 *   gender:      string,
 *   partnerName: string,
 *   eventId:     string,
 * }
 */
// export async function submitFormResponse(req, res) {
//   try {
//     const {
//       token,
//       formData
//     } = req.body ?? {};

//     const {
//       name,
//       email,
//       phone,
//       location,
//       dob,
//       gender,
//       partnerName,
//       eventId,
//     } = formData;

//     // ── 1. Token presence check ────────────────────────────────────────────
//     if (!token) {
//       return res.status(400).json({
//         error:   "TOKEN_MISSING",
//         message: "No token provided.",
//       });
//     }

//     // ── 2. Verify JWT ──────────────────────────────────────────────────────
//     let payload;
//     try {
//       payload = verifyFormToken(token);
//     } catch (err) {
//       const isExpired = err.name === "TokenExpiredError";
//       return res.status(401).json({
//         error:   isExpired ? "TOKEN_EXPIRED" : "TOKEN_INVALID",
//         message: isExpired
//           ? "This form link has expired."
//           : "This form link is invalid.",
//       });
//     }

//     const fanId = payload.sub;

//     // ── 3. Basic field validation ──────────────────────────────────────────
//     const requiredFields = { name, email, phone, location, dob, gender, partnerName, eventId };
//     const missing = Object.entries(requiredFields)
//       .filter(([, v]) => !v || String(v).trim() === "")
//       .map(([k]) => k);

//     if (missing.length) {
//       return res.status(422).json({
//         error:   "VALIDATION_ERROR",
//         message: "Some required fields are missing or empty.",
//         missing,
//       });
//     }

//     // ── 4. Upsert FanProfile ───────────────────────────────────────────────
//     // Only overwrite fields that are currently blank on the profile — this
//     // prevents the form from silently clobbering data that was set elsewhere.
//     // If you'd rather always trust the form, swap $setOnInsert/$set logic.
//     const fan = await FanProfile.findById(fanId);

//     if (!fan) {
//       return res.status(404).json({
//         error:   "FAN_NOT_FOUND",
//         message: "This registration link is no longer valid.",
//       });
//     }

//     // --- NEW: Map the incoming location string to an array of objects ---
//     let formattedLocation = null;
//     if (location && typeof location === "string") {
//       const locationKey = location.trim().toLowerCase();
//       if (CATEGORY_LOCATION_MAP[locationKey]) {
//         formattedLocation = [CATEGORY_LOCATION_MAP[locationKey]];
//       } else {
//         // Fallback: If they enter a city not on the list, just save the city name
//         formattedLocation = [{ city: location.trim(), state: "", country: "" }];
//       }
//     }

//     // Build an update object that only patches genuinely missing fields
//     const profilePatch = {};
    
//     // Notice we use formattedLocation instead of the raw location string
//     const fieldMap = { name, email, phone, location: formattedLocation, dob, gender };

//     for (const [field, value] of Object.entries(fieldMap)) {
//       // Skip if the incoming value is null/undefined
//       if (value === null || value === undefined) continue;

//       const existing = fan[field];
//       const isEmpty =
//         existing === null ||
//         existing === undefined ||
//         existing === "" ||
//         (Array.isArray(existing) && existing.length === 0);

//       if (isEmpty) {
//         // Safely check if it's a string before calling .trim()
//         if (typeof value === "string") {
//           profilePatch[field] = value.trim();
//         } else {
//           // If it's not a string (like our formattedLocation array), just assign it
//           profilePatch[field] = value; 
//         }
//       }
//     }

//     // partnerName / eventId are form-specific — always write them
//     if (partnerName) profilePatch.partnerName = partnerName.trim();
//     if (eventId) profilePatch.eventId         = eventId.trim();

//     if (Object.keys(profilePatch).length) {
//       await FanProfile.updateOne(
//         { _id: fanId },
//         { $set: { ...profilePatch, updatedAt: new Date() } }
//       );
//     }

//     // ── 5. Mark CampaignLink as submitted ─────────────────────────────────
//     const now = new Date();

//     const campaignLink = await CampaignLink.findOneAndUpdate(
//       {
//         fan_id: fanId,
//         status: { $nin: ["expired", "failed", "deleted"] },
//       },
//       {
//         $set: {
//           status:             "completed",
//           delivery_status:    "delivered",
//           form_submitted_at:  now,
//           submission_payload: { name, email, phone, location, dob, gender, partnerName, eventId },
//           updatedAt:          now,
//         },
//       },
//       { new: true, sort: { createdAt: -1 } } // target the most-recent active link
//     );

//     // ── 6. Append to CSV ───────────────────────────────────────────────────
//     try {
//       appendToCsv({
//         submittedAt: now.toISOString(),
//         fanId:       fanId.toString(),
//         campaignId:  campaignLink?.campaign_id ?? "",
//         name,
//         email,
//         phone,
//         location,
//         dob,
//         gender,
//         partnerName,
//         eventId,
//       });
//     } catch (csvErr) {
//       // CSV write failure is non-fatal — log it but don't block the response
//       console.error("[submitFormResponse] CSV append failed:", csvErr);
//     }

//     // ── 7. Respond ─────────────────────────────────────────────────────────
//     return res.status(200).json({
//       message: "Registration successful.",
//       fanId:   fanId.toString(),
//     });

//   } catch (err) {
//     console.error("[submitFormResponse]", err);
//     return res.status(500).json({
//       error:   "SERVER_ERROR",
//       message: "Something went wrong. Please try again.",
//     });
//   }
// }

export async function submitFormResponse(req, res) {
  try {
    const { token, formData } = req.body ?? {};
 
    const {
      name,
      email,
      phone,
      location,
      dob,
      gender,
      partnerName,
      eventId,
    } = formData;
 
    // ── 1. Token presence check ────────────────────────────────────────────
    if (!token) {
      return res.status(400).json({
        error:   "TOKEN_MISSING",
        message: "No token provided.",
      });
    }
 
    // ── 2. Check if token has already been used ────────────────────────────
    const tokenUsage = await checkTokenUsage(token);
    if (tokenUsage) {
      return res.status(410).json({
        error:   "TOKEN_ALREADY_USED",
        message: "This form has already been completed. You cannot submit it again.",
        submittedAt: tokenUsage.used_at,
        previousSubmission: tokenUsage.submission_payload,
      });
    }
 
    // ── 3. Verify JWT ──────────────────────────────────────────────────────
    let payload;
    try {
      payload = verifyFormToken(token);
    } catch (err) {
      const isExpired = err.name === "TokenExpiredError";
      return res.status(401).json({
        error:   isExpired ? "TOKEN_EXPIRED" : "TOKEN_INVALID",
        message: isExpired
          ? "This form link has expired."
          : "This form link is invalid.",
      });
    }
 
    const fanId = payload.sub;
 
    // ── 4. Basic field validation ──────────────────────────────────────────
    const requiredFields = { name, email, phone, location, dob, gender, partnerName, eventId };
    const missing = Object.entries(requiredFields)
      .filter(([, v]) => !v || String(v).trim() === "")
      .map(([k]) => k);
 
    if (missing.length) {
      return res.status(422).json({
        error:   "VALIDATION_ERROR",
        message: "Some required fields are missing or empty.",
        missing,
      });
    }
 
    // ── 5. Upsert FanProfile ───────────────────────────────────────────────
    const fan = await FanProfile.findById(fanId);
 
    if (!fan) {
      return res.status(404).json({
        error:   "FAN_NOT_FOUND",
        message: "This registration link is no longer valid.",
      });
    }
 
    // Map location string to array of objects
    let formattedLocation = null;
    if (location && typeof location === "string") {
      const locationKey = location.trim().toLowerCase();
      if (CATEGORY_LOCATION_MAP[locationKey]) {
        formattedLocation = [CATEGORY_LOCATION_MAP[locationKey]];
      } else {
        formattedLocation = [{ city: location.trim(), state: "", country: "" }];
      }
    }
 
    const profilePatch = {};
    const fieldMap = { name, email, phone, location: formattedLocation, dob, gender };
 
    for (const [field, value] of Object.entries(fieldMap)) {
      if (value === null || value === undefined) continue;
 
      const existing = fan[field];
      const isEmpty =
        existing === null ||
        existing === undefined ||
        existing === "" ||
        (Array.isArray(existing) && existing.length === 0);
 
      if (isEmpty) {
        profilePatch[field] = typeof value === "string" ? value.trim() : value;
      }
    }
 
    if (partnerName) profilePatch.partnerName = partnerName.trim();
    if (eventId)     profilePatch.eventId     = eventId.trim();
 
    if (Object.keys(profilePatch).length) {
      await FanProfile.updateOne(
        { _id: fanId },
        { $set: { ...profilePatch, updatedAt: new Date() } }
      );
    }
 
    // ── 6. Mark CampaignLink as submitted ──────────────────────────────────
    const now = new Date();
    const submissionPayload = { name, email, phone, location, dob, gender, partnerName, eventId };
 
    const campaignLink = await CampaignLink.findOneAndUpdate(
      {
        fan_id: fanId,
        status: { $nin: ["expired", "failed", "deleted"] },
      },
      {
        $set: {
          status:             "completed",
          delivery_status:    "delivered",
          form_submitted_at:  now,
          submission_payload: submissionPayload,
          updatedAt:          now,
        },
      },
      { new: true, sort: { createdAt: -1 } }
    );
 
    // ── 7. Record token as used (BEFORE appending to CSV) ──────────────────
    // This ensures that even if the CSV write fails, the token is marked as used.
    try {
      await markTokenAsUsed(token, fanId, submissionPayload);
    } catch (tokenErr) {
      console.error("[submitFormResponse] Failed to mark token as used:", tokenErr);
      // This is critical — we don't want to allow token reuse.
      // Return error so the client knows the submission status is unclear.
      return res.status(500).json({
        error:   "TOKEN_TRACKING_FAILED",
        message: "Submission recorded but token tracking failed. Please contact support.",
      });
    }
 
    // ── 8. Append to CSV ───────────────────────────────────────────────────
    try {
      appendToCsv({
        submittedAt: now.toISOString(),
        fanId:       fanId.toString(),
        campaignId:  campaignLink?.campaign_id ?? "",
        name,
        email,
        phone,
        location,
        dob,
        gender,
        partnerName,
        eventId,
      });
    } catch (csvErr) {
      // CSV write failure is non-fatal — token is already marked as used
      console.error("[submitFormResponse] CSV append failed:", csvErr);
    }
 
    // ── 9. Respond ─────────────────────────────────────────────────────────
    return res.status(200).json({
      message: "Registration successful.",
      fanId:   fanId.toString(),
    });
 
  } catch (err) {
    console.error("[submitFormResponse]", err);
    return res.status(500).json({
      error:   "SERVER_ERROR",
      message: "Something went wrong. Please try again.",
    });
  }
}