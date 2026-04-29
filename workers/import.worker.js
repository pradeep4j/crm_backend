/**
 * importWorker.js
 *
 * Run this as a SEPARATE PROCESS from your main Express server:
 *   node jobs/importWorker.js
 *
 * It picks jobs off the "fan-import" queue, runs the Python cleaner as a
 * child process, then batch-upserts cleaned rows into MongoDB.
 *
 * After a successful import it automatically triggers migrate() to sync
 * legacy MySQL bookings into TixmojoPhpTickets with full dedup on
 * contact_id / email / phone.
 *
 * Progress is written back to BullMQ and can be polled via GET /import/:jobId
 */

import { Worker } from "bullmq";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import csv from "csv-parser";
import { connectDB } from "../config/db.js";
import { mapZohoRowToFan } from "../utils/helpers/import.helper.js";
import { importZohoFansService } from "../services/fanProfileServices/FanService.js";
import { redisConnection } from "../queues/import.queue.js";
import { migrate } from "../scripts/migrateTixmojoPhp.js"
import Organization from "../models/organization.model.js";

// ─── Constants ───────────────────────────────────────────────────────────────

const CLEANER_SCRIPTS = {
  zoho: path.resolve("scripts/clean_crm.js"),
  mgl: path.resolve("scripts/clean_mgl.js"),
};
const BATCH_SIZE = 2000;

// ─── Worker ──────────────────────────────────────────────────────────────────

await connectDB();

const worker = new Worker(
  "fan-import",
  async (job) => {
    const { inputPath, organizationId, importTag, importType = "zoho" } = job.data;

    const cleanerScript = CLEANER_SCRIPTS[importType];
    if (!cleanerScript) {
      throw new Error(`Unknown importType for queue worker: "${importType}"`);
    }

    const dir = path.dirname(inputPath);
    const base = path.basename(inputPath, path.extname(inputPath));
    const cleanPath = path.join(dir, `${base}_cleaned.csv`);
    const reportPath = path.join(dir, `${base}_report.txt`);

    // ── PHASE 1: cleaning (0 → 30%) ───────────────────────────────────────
    await job.updateProgress({ phase: "cleaning", percent: 5, message: "Running data cleaner…" });
    await runCleaner(cleanerScript, inputPath, cleanPath, reportPath);
    if (!fs.existsSync(cleanPath)) {
      throw new Error(`Cleaner exited 0 but produced no output at ${cleanPath}`);
    }
    await job.updateProgress({ phase: "cleaning", percent: 30, message: "Cleaning complete" });

    // ── PHASE 2: Stream cleaned CSV + batch upsert (30 → 90%) ─────────────
    const totalRows = await countCsvRows(cleanPath);
    let processedRows = 0;
    let batch = [];
    const importStats = { created: 0, updated: 0, merged: 0 };

    const flush = async () => {
      if (batch.length === 0) return;
      const toFlush = batch;
      batch = [];
      const result = await importZohoFansService(organizationId, toFlush, importTag);
      importStats.created += result.created;
      importStats.updated += result.updated;
      importStats.merged += result.merged;
      processedRows += toFlush.length;

      // Map processed rows to 30–90% range (leaving 90–100% for migrate)
      const percent = 30 + Math.round((processedRows / totalRows) * 60);
      await job.updateProgress({
        phase: "importing",
        percent: Math.min(percent, 90),
        message: `Imported ${processedRows.toLocaleString()} / ${totalRows.toLocaleString()} rows`,
        stats: importStats,
      });
    };

    // for-await respects backpressure: only one batch is in flight at a time,
    // so the event loop stays free for BullMQ's lock-renewal timer.
    const stream = fs.createReadStream(cleanPath).pipe(csv());
    for await (const row of stream) {
      const fan = mapZohoRowToFan(row, importTag);
      if (fan) batch.push(fan);
      if (batch.length >= BATCH_SIZE) await flush();
    }
    await flush();

    // ── PHASE 3: Cleanup (90 → 93%) ───────────────────────────────────────
    await job.updateProgress({ phase: "cleanup", percent: 90, message: "Cleaning up files…" });
    // cleanup(inputPath, cleanPath, reportPath);

    // ── PHASE 4: MySQL → MongoDB migration (93 → 100%) ────────────────────
    // Now that FanProfiles are fully populated from the CSV import above,
    // run the legacy MySQL migration. It will match on email then phone to
    // find the contact_id just created/updated in Phase 2 — no duplicates.
    // ── PHASE 4: MySQL → MongoDB migration (93 → 100%) ────────────────────

    // Fetch the organization to check its name
    const org = await Organization.findById(organizationId);
    let migrateStats = {};

    console.log("Organization: ", org ? org.name : "Not found");

    if (org && org.name?.trim().toLowerCase() === "bollywoodclubx") {
      await job.updateProgress({
        phase: "migrating",
        percent: 93,
        message: "Syncing legacy MySQL bookings…",
      });

      try {
        migrateStats = await migrate(organizationId);
      } catch (err) {
        // Log but don't fail the whole job — the CSV import succeeded.
        console.error(`⚠️  migrate() failed for job ${job.id}:`, err.message);
        migrateStats = { error: err.message };
      }
    } else {
      // Skip logic for all other organizations
      await job.updateProgress({
        phase: "migrating",
        percent: 93,
        message: "Skipping MySQL migration (Not applicable to this organization)…",
      });
      migrateStats = { skipped: true, reason: "Organization is not BollywoodClubX" };
    }

    await job.updateProgress({ phase: "done", percent: 100, message: "Import complete" });

    return {
      importStats,
      migrateStats,
      totalRows,
      reportPath,
    };
  },
  {
    connection: redisConnection,
    concurrency: 2,
    // Imports can take several minutes per batch; the default 30s lock
    // expires while a Mongo upsert is in flight and BullMQ then spams
    // "could not renew lock" forever. Give the job real headroom.
    lockDuration: 5 * 60 * 1000,         // 5 minutes
    stalledInterval: 60 * 1000,          // check for stalled jobs every 60s
    maxStalledCount: 1,
  }
);

// ─── Helpers ─────────────────────────────────────────────────────────────────

function runCleaner(scriptPath, inputPath, outputPath, reportPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, inputPath, outputPath, reportPath], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (data) => process.stdout.write(`[cleaner] ${data}`));
    child.stderr.on("data", (data) => process.stderr.write(`[cleaner] ${data}`));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Cleaner exited with code ${code}`));
    });
    child.on("error", reject);
  });
}

function countCsvRows(filePath) {
  return new Promise((resolve, reject) => {
    let count = 0;
    fs.createReadStream(filePath)
      .pipe(csv())
      .on("data", () => count++)
      .on("end", () => resolve(Math.max(count, 1)))
      .on("error", reject);
  });
}

function cleanup(...paths) {
  for (const p of paths) {
    try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch { }
  }
}

// ─── Lifecycle logging ────────────────────────────────────────────────────────

worker.on("completed", (job, result) => {
  console.log(
    `✅ Job ${job.id} complete — import: ${JSON.stringify(result.importStats)} | migrate: ${JSON.stringify(result.migrateStats)}`
  );
});

worker.on("failed", (job, err) => {
  console.error(`❌ Job ${job.id} failed — ${err.message}`);
});

console.log("🚀 Import worker started, waiting for jobs…");