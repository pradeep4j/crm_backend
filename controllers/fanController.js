import * as fanService from '../services/fanProfileServices/FanService.js';
import csv from 'csv-parser';
import fs from 'fs';
import path from 'path';
import { mapCsvRowToFan, mapEventbriteRowToFan, mapZohoRowToFan } from '../utils/helpers/import.helper.js';
import { FanProfile } from '../models/fanProfile.js';

// ---------------------------------------------------------------------------
// Utility: standardised async wrapper so routes never need try/catch
// ---------------------------------------------------------------------------

const csvCell = (value) => {
  if (value === null || value === undefined) return '';
  const str = value instanceof Date ? value.toISOString() : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};
 
const csvRow = (values) => values.map(csvCell).join(',') + '\r\n';

// ── Column definitions ───────────────────────────────────────────────────────
// Order here = order in CSV. Adding/removing a column is a one-line change.
 
const COLUMNS = [
  { header: 'Fan ID',              pick: (f) => f._id },
  { header: 'Display Name',        pick: (f) => f.displayName },
  { header: 'Email (Primary)',     pick: (f) => f.email },
  { header: 'Emails (All)',        pick: (f) => (f.emails || []).join('; ') },
  { header: 'Phone (Primary)',     pick: (f) => f.phone },
  { header: 'Phones (All)',        pick: (f) => (f.phones || []).join('; ') },
  { header: 'Date of Birth',       pick: (f) => f.dob },
  { header: 'Gender',              pick: (f) => f.gender },
 
  // Location — pick primary entry, fall back to first
  { header: 'City',                pick: (f) => primaryLocation(f)?.city },
  { header: 'State',               pick: (f) => primaryLocation(f)?.state },
  { header: 'Country',             pick: (f) => primaryLocation(f)?.country },
 
  { header: 'Status',              pick: (f) => f.status },
  { header: 'Source',              pick: (f) => f.source },
  { header: 'Tags',                pick: (f) => (f.tags || []).join('; ') },
 
  // Consent
  { header: 'Email Opt-In',        pick: (f) => boolToYesNo(f.consent?.emailOptIn) },
  { header: 'SMS Opt-In',          pick: (f) => boolToYesNo(f.consent?.smsOptIn) },
  { header: 'Consented At',        pick: (f) => f.consent?.consentedAt },
 
  // Metrics
  { header: 'Total Spent',         pick: (f) => f.metrics?.totalSpent ?? 0 },
  { header: 'Total Orders',        pick: (f) => f.metrics?.totalOrders ?? 0 },
  { header: 'Last Purchase At',    pick: (f) => f.metrics?.lastPurchaseAt },
  { header: 'Events Attended',     pick: (f) => f.metrics?.totalEventsAttended ?? 0 },
  { header: 'Last Event At',       pick: (f) => f.metrics?.lastEventAttendedAt },
  { header: 'Engagement Score',    pick: (f) => f.metrics?.engagementScore ?? 0 },
  { header: 'Churn Risk',          pick: (f) => f.metrics?.churnRisk ?? 0 },
 
  // RFM
  { header: 'RFM Recency',         pick: (f) => f.rfm?.recency },
  { header: 'RFM Frequency',       pick: (f) => f.rfm?.frequency },
  { header: 'RFM Monetary',        pick: (f) => f.rfm?.monetary },
  { header: 'RFM Composite',       pick: (f) => f.rfm?.compositeScore },
  { header: 'RFM Segment',         pick: (f) => f.rfm?.segment },
 
  // Notes count (not the content — too noisy for a CSV)
  { header: 'Notes Count',         pick: (f) => (f.notes || []).length },
 
  // Timestamps
  { header: 'Created At',          pick: (f) => f.createdAt },
  { header: 'Updated At',          pick: (f) => f.updatedAt },
];
 
const primaryLocation = (f) => {
  if (!f.location?.length) return null;
  return f.location.find((l) => l.isPrimary) || f.location[0];
};
 
const boolToYesNo = (v) => (v === true ? 'Yes' : v === false ? 'No' : '');
 
// ── Query builder (mirrors listFans filter shape) ────────────────────────────
 
const buildQuery = (organizationId, qs = {}) => {
  const query = { organizationId, deletedAt: null };
 
  if (qs.status) {
    query.status = Array.isArray(qs.status) ? { $in: qs.status } : qs.status;
  }
 
  if (qs.tags) {
    const tags = Array.isArray(qs.tags) ? qs.tags : String(qs.tags).split(',');
    query.tags = { $in: tags };
  }
 
  if (qs.segment) {
    query['rfm.segment'] = qs.segment;
  }
 
  if (qs.source) {
    query.source = qs.source;
  }
 
  if (qs.search?.trim()) {
    // Match listFans behaviour: text search across name/email
    query.$text = { $search: qs.search.trim() };
  }
 
  return query;
};
 

/**
 * Wraps an async controller fn. Forwards thrown errors to next() so your
 * central Express error handler (errorHandler middleware) takes over.
 */
export const catchAsync = fn => (req, res, next) => fn(req, res, next).catch(next);

// ---------------------------------------------------------------------------
// 1. Contact List
// ---------------------------------------------------------------------------

export const listFans = catchAsync(async (req, res) => {
  const result = await fanService.listFans(req.params.organizationId, req.query);
  res.json(result);
});

// ---------------------------------------------------------------------------
// 2. Tag Management
// ---------------------------------------------------------------------------

export const addTag = catchAsync(async (req, res) => {
  const { organizationId, fanProfileId } = req.params;
  const { tag } = req.body;

  if (!tag?.trim()) return res.status(400).json({ error: 'tag is required' });

  const profile = await fanService.addTag(organizationId, fanProfileId, tag);
  res.json({ tags: profile.tags });
});

export const removeTag = catchAsync(async (req, res) => {
  const { organizationId, fanProfileId, tag } = req.params;

  const profile = await fanService.removeTag(organizationId, fanProfileId, tag);
  res.json({ tags: profile.tags });
});

export const bulkTag = catchAsync(async (req, res) => {
  const { organizationId } = req.params;
  const { fanProfileIds, tag, mode } = req.body;

  const result = await fanService.bulkTag(organizationId, { fanProfileIds, tag, mode });
  res.json(result);
});

// ---------------------------------------------------------------------------
// 3. Notes
// ---------------------------------------------------------------------------

export const addNote = catchAsync(async (req, res) => {
  const { organizationId, fanProfileId } = req.params;
  const { content } = req.body;

  const note = await fanService.addNote(organizationId, fanProfileId, content);
  res.status(201).json({ note });
});

// ---------------------------------------------------------------------------
// 4. Consent
// ---------------------------------------------------------------------------

export const updateConsent = catchAsync(async (req, res) => {
  const { organizationId, fanProfileId } = req.params;
  const { emailOptIn, smsOptIn } = req.body;

  const consent = await fanService.updateConsent(organizationId, fanProfileId, { emailOptIn, smsOptIn });
  res.json({ consent });
});

// ---------------------------------------------------------------------------
// 5. Single Fan Details (with tickets)
// ---------------------------------------------------------------------------

export const getFanDetails = catchAsync(async (req, res) => {
  const { organizationId, fanProfileId } = req.params;

  const result = await fanService.getFanDetails(organizationId, fanProfileId);
  // console.log("fan details result: ", result);

  res.json(result);
});

// Import Fans via JSON
export const importFansController = catchAsync(async (req, res) => {
  const { organizationId } = req.params;
  const { fans, importTag } = req.body;

  if (!Array.isArray(fans) || fans.length === 0) {
    return res.status(400).json({ message: 'Fans array required' });
  }

  const result = await fanService.importFansService(organizationId, fans, importTag);

  res.status(201).json(result);
});

export const importFansFromCSV = async (req, res) => {
  const { organizationId } = req.params;
  const { importType = "csv", importTag } = req.body;

  if (!req.file) {
    return res.status(400).json({ message: "CSV file required" });
  }

  // 1. Define how many records to process at once
  const BATCH_SIZE = 1000; 
  let currentBatch = [];
  
  // Track overall stats
  let totalCreated = 0;
  let totalUpdated = 0;
  let totalMerged = 0;

  try {
    const stream = fs.createReadStream(req.file.path).pipe(csv());

    // 2. Use 'for await' to iterate over the stream asynchronously
    for await (const row of stream) {
      let fan;

      if (importType === "eventbrite") {
        fan = mapEventbriteRowToFan(row, importTag);
      } else if (importType === "zoho") {
        fan = mapZohoRowToFan(row, importTag);
      } else {
        fan = mapCsvRowToFan(row);
      }

      if (fan) {
        currentBatch.push(fan);
      }

      // 3. When the batch is full, process it and clear memory
      if (currentBatch.length >= BATCH_SIZE) {
        const result = await processBatch(importType, organizationId, currentBatch, importTag);
        
        totalCreated += result.created || 0;
        totalUpdated += result.updated || 0;
        totalMerged += result.merged || 0;

        // CRITICAL: Empty the array to free up RAM
        currentBatch = []; 
      }
    }

    // 4. The loop finishes when the file ends. Process any leftover rows.
    if (currentBatch.length > 0) {
      const result = await processBatch(importType, organizationId, currentBatch, importTag);
      totalCreated += result.created || 0;
      totalUpdated += result.updated || 0;
      totalMerged += result.merged || 0;
    }

    // 5. Cleanup and respond
    fs.unlinkSync(req.file.path);
    
    return res.status(201).json({
      message: "Import complete",
      stats: { created: totalCreated, updated: totalUpdated, merged: totalMerged }
    });

  } catch (err) {
    // Attempt to clean up the file even if an error occurs
    if (fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    return res.status(500).json({ message: err.message });
  }
};

// Helper function to keep your controller clean
const processBatch = async (importType, organizationId, batch, importTag) => {
  if (importType === "zoho") {
    return await fanService.importZohoFansService(organizationId, batch, importTag);
  } else {
    return await fanService.importFansService(organizationId, batch, importTag);
  }
};

// ---------------------------------------------------------------------------
// 6. Profile Management
// ---------------------------------------------------------------------------

export const updateProfile = catchAsync(async (req, res) => {
  const { organizationId, fanProfileId } = req.params;
  
  const fan = await fanService.updateProfile(organizationId, fanProfileId, req.body);

  res.json({ 
    message: 'Profile updated successfully', 
    fan 
  });
});

export const deleteProfile = catchAsync(async (req, res) => {
  const { organizationId, fanProfileId } = req.params;

  await fanService.deleteProfile(organizationId, fanProfileId);

  res.json({ 
    message: 'Fan profile deleted successfully' 
  });
});

export const createFan = catchAsync(async (req, res) => {
  const { organizationId } = req.params;
  console.log("Organization ID :", organizationId);
  const fan = await fanService.createFan(organizationId, req.body);
  res.status(201).json(fan);
});

export const addFanNote = catchAsync(async (req, res) => {
  const { organizationId, fanProfileId } = req.params;
  const { content } = req.body;

  if (!content?.trim()) {
    return res.status(400).json({ message: "Note content is required." });
  }

  const fan = await FanProfile.findOne({ _id: fanProfileId, organizationId });
  if (!fan) return res.status(404).json({ message: "Fan not found." });

  const note = { content: content.trim() };  // createdAt defaults via schema
  fan.notes.push(note);
  await fan.save();

  // Return only the newly created subdocument so the client
  // can push it into the cached notes array (includes _id + createdAt)
  const saved = fan.notes[fan.notes.length - 1];
  res.status(201).json(saved);
});


// DELETE /organizers/:organizationId/fans/:fanProfileId/notes/:noteId
export const deleteFanNote = catchAsync(async (req, res) => {
  const { organizationId, fanProfileId, noteId } = req.params;

  const fan = await FanProfile.findOne({ _id: fanProfileId, organizationId });
  if (!fan) return res.status(404).json({ message: "Fan not found." });

  const note = fan.notes.id(noteId);
  if (!note) return res.status(404).json({ message: "Note not found." });

  note.deleteOne();   // Mongoose subdocument removal
  await fan.save();

  res.status(200).json({ message: "Note deleted.", noteId });
});

// export const exportFansToCSV = async (req, res, next) => {
//   const organizationId = req.headers['x-organization-id'];
 
//   if (!organizationId) {
//     return res.status(400).json({ error: 'x-organization-id header is required' });
//   }
 
//   try {
//     const query = buildQuery(organizationId, req.query);
 
//     // Filename: org-fans-2026-04-16.csv
//     const dateStr = new Date().toISOString().slice(0, 10);
//     const filename = `fans-${organizationId}-${dateStr}.csv`;
 
//     // Response headers — set BEFORE writing any body
//     res.setHeader('Content-Type', 'text/csv; charset=utf-8');
//     res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
//     res.setHeader('Cache-Control', 'no-store');
//     res.setHeader('X-Content-Type-Options', 'nosniff');
 
//     // BOM so Excel opens UTF-8 correctly (names with accents, emoji tags, etc.)
//     res.write('\uFEFF');
 
//     // Header row
//     res.write(csvRow(COLUMNS.map((c) => c.header)));
 
//     // Stream rows from MongoDB via cursor. batchSize tunes round-trips.
//     const cursor = FanProfile.find(query)
//       .select(
//         '_id displayName email emails phone phones dob gender location ' +
//         'status source tags consent metrics rfm notes createdAt updatedAt'
//       )
//       .lean()
//       .cursor({ batchSize: 500 });
 
//     let rowCount = 0;
 
//     for await (const fan of cursor) {
//       const row = COLUMNS.map((col) => col.pick(fan));
//       // Backpressure-aware: if the socket buffer is full, wait before writing more
//       const ok = res.write(csvRow(row));
//       if (!ok) {
//         await new Promise((resolve) => res.once('drain', resolve));
//       }
//       rowCount += 1;
//     }
 
//     res.end();
//     console.log(`[FanExport] org=${organizationId} rows=${rowCount}`);
//   } catch (err) {
//     // If headers already sent, we can't send JSON — just terminate the stream.
//     // Express's default error handler will log the error for us via next().
//     if (res.headersSent) {
//       console.error('[FanExport] Error mid-stream:', err);
//       res.end();
//       return;
//     }
//     next(err);
//   }
// };

export const exportFansToCSV = async (req, res, next) => {
  console.log("Export to CSV requested with query: ", req.query);
  const organizationId = req.headers['x-organization-id'];
 
  if (!organizationId) {
    return res.status(400).json({ error: 'x-organization-id header is required' });
  }
 
  try {
    const query = buildQuery(organizationId, req.query);
 
    // ── Resolve output path ──────────────────────────────────────────────────
    // ./exports/fans-<orgId>-<YYYY-MM-DD_HH-MM-SS>.csv
    const exportDir = path.resolve(process.cwd(), 'exports');
    fs.mkdirSync(exportDir, { recursive: true }); // no-op if already exists
 
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const timestamp =
      `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_` +
      `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
 
    const filename = `fans-${organizationId}-${timestamp}.csv`;
    const filepath = path.join(exportDir, filename);
 
    // ── Open write stream ────────────────────────────────────────────────────
    const fileStream = fs.createWriteStream(filepath, { encoding: 'utf-8' });
 
    // BOM so Excel on Windows reads UTF-8 correctly
    fileStream.write('\uFEFF');
 
    // Header row
    fileStream.write(csvRow(COLUMNS.map((c) => c.header)));
 
    // ── Stream rows from MongoDB ─────────────────────────────────────────────
    const cursor = FanProfile.find(query)
      .select(
        '_id displayName email emails phone phones dob gender location ' +
        'status source tags consent metrics rfm notes createdAt updatedAt'
      )
      .lean()
      .cursor({ batchSize: 500 });
 
    let rowCount = 0;
 
    for await (const fan of cursor) {
      const row = COLUMNS.map((col) => col.pick(fan));
      const ok = fileStream.write(csvRow(row));
      // Backpressure: pause cursor iteration until the file stream drains
      if (!ok) {
        await new Promise((resolve) => fileStream.once('drain', resolve));
      }
      rowCount += 1;
    }
 
    // ── Close file cleanly and wait for flush ────────────────────────────────
    await new Promise((resolve, reject) => {
      fileStream.end((err) => (err ? reject(err) : resolve()));
    });
 
    const { size } = fs.statSync(filepath);
    console.log(`[FanExport] org=${organizationId} rows=${rowCount} file=${filepath} size=${size}B`);
 
    // ── JSON summary response ────────────────────────────────────────────────
    return res.status(200).json({
      ok:       true,
      filepath,                      // absolute path on the server
      filename,
      rowCount,
      sizeBytes: size,
    });
  } catch (err) {
    next(err);
  }
};