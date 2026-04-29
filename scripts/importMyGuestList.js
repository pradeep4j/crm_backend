/**
 * importMyGuestList.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Imports cleaned MyGuestList fan profiles (fan_profiles_cleaned.json) into
 * the FanProfile MongoDB collection.
 *
 * Duplicate-detection strategy
 * ─────────────────────────────
 * A record is considered a DUPLICATE and is SKIPPED if ANY of its contact
 * identifiers already exist for this organizer in the collection:
 *   • email  matches an existing  email  OR any value in emails[]
 *   • phone  matches an existing  phone  OR any value in phones[]
 *   • emails[] has ANY overlap with existing email / emails[]
 *   • phones[] has ANY overlap with existing phone / phones[]
 *
 * Records with no email AND no phone are dropped before even hitting Mongo.
 *
 * Usage
 * ─────
 *   node importMyGuestList.js
 *
 * Required env vars (.env):
 *   MONGODB_URI      – MongoDB connection string
 *   ORG_ID           – ObjectId of the organizer this import belongs to
 *
 * Optional env vars:
 *   JSON_PATH        – path to cleaned JSON file (default: ./fan_profiles_cleaned.json)
 *   BATCH_SIZE       – insertMany batch size         (default: 500)
 *   DRY_RUN          – set to "true" to simulate without writing (default: false)
 */

import mongoose from "mongoose";
import { readFile } from "fs/promises";
import "dotenv/config";
import { connectDB } from "../config/db.js";
import { FanProfile } from "../models/fanProfile.js";

// ── Config ────────────────────────────────────────────────────────────────────

const JSON_PATH  = process.env.JSON_PATH  || "./fan_profiles_cleaned.json";
const BATCH_SIZE = parseInt(process.env.BATCH_SIZE || "500", 10);
const DRY_RUN    = process.env.DRY_RUN === "true";
const ORG_ID     = process.env.BCX_ORG_ID;

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Chunk an array into arrays of at most `size` elements.
 */
function chunk(arr, size) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

/**
 * Build the full set of contact identifiers (email + phone variants)
 * from a cleaned record so we can check them all against the DB.
 */
function allEmails(rec) {
  return [...new Set([rec.email, ...(rec.emails || [])].filter(Boolean).map(e => e.toLowerCase()))];
}

function allPhones(rec) {
  return [...new Set([rec.phone, ...(rec.phones || [])].filter(Boolean))];
}

/**
 * For a batch of candidate records, fetch every existing FanProfile whose
 * email/emails/phone/phones overlaps with any value in the batch.
 * Returns a Set of all "taken" identifiers (emails + phones).
 */
async function fetchExistingIdentifiers(orgId, records) {
  const emailsToCheck = [...new Set(records.flatMap(allEmails))];
  const phonesToCheck = [...new Set(records.flatMap(allPhones))];

  if (!emailsToCheck.length && !phonesToCheck.length) return { takenEmails: new Set(), takenPhones: new Set() };

  // One query: find any doc where ANY of the four contact fields overlaps
  const existing = await FanProfile.find({
    organizerId: orgId,
    deletedAt: null,
    $or: [
      ...(emailsToCheck.length ? [
        { email:  { $in: emailsToCheck } },
        { emails: { $in: emailsToCheck } }
      ] : []),
      ...(phonesToCheck.length ? [
        { phone:  { $in: phonesToCheck } },
        { phones: { $in: phonesToCheck } }
      ] : [])
    ]
  }).select("email emails phone phones").lean();

  const takenEmails = new Set();
  const takenPhones = new Set();

  for (const doc of existing) {
    if (doc.email)  takenEmails.add(doc.email.toLowerCase());
    for (const e of (doc.emails || [])) takenEmails.add(e.toLowerCase());
    if (doc.phone)  takenPhones.add(doc.phone);
    for (const p of (doc.phones || [])) takenPhones.add(p);
  }

  return { takenEmails, takenPhones };
}

/**
 * Returns true if this record collides with ANY already-taken identifier.
 */
function isDuplicate(rec, takenEmails, takenPhones) {
  for (const e of allEmails(rec)) {
    if (takenEmails.has(e)) return true;
  }
  for (const p of allPhones(rec)) {
    if (takenPhones.has(p)) return true;
  }
  return false;
}

/**
 * Map a cleaned JSON record → FanProfile document shape.
 * Strips the _importMeta helper field before insert.
 */
function toFanProfileDoc(rec, orgId) {
  const doc = {
    organizerId: new mongoose.Types.ObjectId(orgId),

    email:       rec.email       || undefined,
    emails:      rec.emails?.length      ? rec.emails      : undefined,
    phone:       rec.phone       || undefined,
    phones:      rec.phones?.length      ? rec.phones      : undefined,
    displayName: rec.displayName || undefined,

    dob:    rec.dob    ? new Date(rec.dob)    : undefined,
    gender: rec.gender || undefined,

    location: rec.location?.length ? rec.location : undefined,

    source: "import",
    status: "imported",

    tags:  [],
    notes: (rec.notes || []).map(n => ({
      content:   n.content,
      createdAt: n.createdAt ? new Date(n.createdAt) : new Date()
    })),

    consent: {
      emailOptIn:  rec.consent?.emailOptIn  ?? true,
      smsOptIn:    rec.consent?.smsOptIn    ?? false,
      consentedAt: rec.consent?.consentedAt
        ? new Date(rec.consent.consentedAt)
        : undefined
    },

    // Store non-schema CRM columns in customFields map
    customFields: rec.customFields && Object.keys(rec.customFields).length
      ? rec.customFields
      : undefined,

    lastSyncedAt: new Date()
  };

  // Remove top-level undefined keys so Mongoose defaults kick in cleanly
  return Object.fromEntries(Object.entries(doc).filter(([, v]) => v !== undefined));
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function run() {
  if (!ORG_ID) {
    console.error("❌  ORG_ID env var is required.");
    process.exit(1);
  }

  // ── Load JSON ──
  console.log(`📂  Loading ${JSON_PATH} …`);
  const raw     = await readFile(JSON_PATH, "utf8");
  const allRecs = JSON.parse(raw);
  console.log(`📦  Records loaded: ${allRecs.length}`);

  // ── Pre-flight: drop blank records (no email AND no phone) ──
  const viable = allRecs.filter(r => allEmails(r).length > 0 || allPhones(r).length > 0);
  const blankDropped = allRecs.length - viable.length;
  console.log(`🗑️   Dropped (no email & no phone): ${blankDropped}`);
  console.log(`✅  Viable records: ${viable.length}`);

  if (DRY_RUN) {
    console.log("\n⚠️   DRY_RUN=true — no data will be written.");
  }

  // ── Connect ──
  await connectDB();
  console.log("🔗  MongoDB connected\n");

  // ── Process in batches ──
  const batches = chunk(viable, BATCH_SIZE);

  let totalInserted  = 0;
  let totalSkipped   = 0;
  let totalErrors    = 0;

  for (let i = 0; i < batches.length; i++) {
    const batch    = batches[i];
    const batchNum = i + 1;
    process.stdout.write(`⏳  Batch ${batchNum}/${batches.length} (${batch.length} records) … `);

    // ── 1. Identify duplicates for this entire batch in ONE query ──
    const { takenEmails, takenPhones } = await fetchExistingIdentifiers(ORG_ID, batch);

    // ── 2. Split batch into new vs duplicate ──
    const toInsert  = [];
    let   batchSkip = 0;

    // Also deduplicate WITHIN the batch itself (e.g. same email appears twice in CSV)
    const seenInBatch = { emails: new Set(), phones: new Set() };

    for (const rec of batch) {
      // Skip if already in DB
      if (isDuplicate(rec, takenEmails, takenPhones)) {
        batchSkip++;
        continue;
      }

      // Skip if we've already queued this identifier earlier in the same batch
      const recEmails = allEmails(rec);
      const recPhones = allPhones(rec);

      const seenEmail = recEmails.some(e => seenInBatch.emails.has(e));
      const seenPhone = recPhones.some(p => seenInBatch.phones.has(p));

      if (seenEmail || seenPhone) {
        batchSkip++;
        continue;
      }

      // Mark as seen within this batch
      recEmails.forEach(e => seenInBatch.emails.add(e));
      recPhones.forEach(p => seenInBatch.phones.add(p));

      toInsert.push(toFanProfileDoc(rec, ORG_ID));
    }

    totalSkipped += batchSkip;

    // ── 3. Insert new records ──
    if (toInsert.length === 0) {
      console.log(`skipped all ${batchSkip}.`);
      continue;
    }

    if (DRY_RUN) {
      console.log(`[DRY RUN] would insert ${toInsert.length}, skip ${batchSkip}.`);
      totalInserted += toInsert.length;
      continue;
    }

    try {
      // ordered:false — continue on duplicate key errors (extra safety net
      // in case two concurrent runs happen or an index catches something
      // our pre-check missed)
      const result = await FanProfile.insertMany(toInsert, {
        ordered: false,
        // Don't run Mongoose validation for performance on large imports;
        // data was already validated during the clean step.
        // Remove this line if you want full validation.
        lean: true
      });

      const inserted = result.length;
      totalInserted += inserted;
      console.log(`inserted ${inserted}, skipped ${batchSkip}.`);

    } catch (err) {
      // insertMany with ordered:false throws a BulkWriteError but still
      // inserts all non-conflicting docs. Extract the real insert count.
      if (err.name === "MongoBulkWriteError" || err.code === 11000) {
        const inserted = err.result?.insertedCount ?? 0;
        const dupeCount = (err.writeErrors || []).length;
        totalInserted += inserted;
        totalErrors   += dupeCount;
        console.log(`inserted ${inserted}, skipped ${batchSkip}, caught ${dupeCount} late dupes.`);
      } else {
        totalErrors++;
        console.error(`\n❌  Batch ${batchNum} failed:`, err.message);
      }
    }
  }

  // ── Summary ──
  console.log("\n─────────────────────────────────────────");
  console.log("🏁  Import complete");
  console.log(`    Input records:    ${allRecs.length}`);
  console.log(`    Blank dropped:    ${blankDropped}`);
  console.log(`    Duplicates skipped: ${totalSkipped}`);
  console.log(`    Inserted:         ${totalInserted}`);
  console.log(`    Late-dupe errors: ${totalErrors}`);
  console.log("─────────────────────────────────────────\n");

  process.exit(0);
}

run().catch(err => {
  console.error("❌  Fatal:", err);
  process.exit(1);
});
