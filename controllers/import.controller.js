import fs            from "fs";
import path          from "path";
import { importQueue } from "../queues/import.queue.js";
import {Tag } from "../models/tag.model.js";

/**
 * POST /api/fans/:organizerId/import
 *
 * Accepts the CSV upload, enqueues a background job, and returns a jobId
 * immediately (~200ms). The client polls GET /api/fans/import/:jobId for
 * live progress.
 *
 * Replaces the old synchronous importFansFromCSV that blocked for 2+ minutes.
 */
export const importFansFromCSV = async (req, res) => {
  const { organizationId }            = req.params;
  const { importType = "zoho" } = req.body;
  const importTag = req.body.importTag?.toLowerCase();

  console.log("Organization ID :", organizationId);

  if (!req.file) {
    return res.status(400).json({ message: "CSV file required" });
  }

  const QUEUED_TYPES = new Set(["zoho", "mgl"]);

  if (!QUEUED_TYPES.has(importType)) {
    return res.status(400).json({
      message: `Queue-based import only supports importType: ${[...QUEUED_TYPES].join(", ")}`,
    });
  }

  try {
    const jobId = `import-${organizationId}-${Date.now()}`;

    if (importTag) {
      const tagValue = importTag.trim().toLowerCase();
      await Tag.findOneAndUpdate(
        { organizationId, value: tagValue },
        { $setOnInsert: { organizationId, value: tagValue, tagType: "primary" } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    }

    const job = await importQueue.add(
      `${importType}-import`,
      {
        inputPath:   req.file.path,
        organizationId,
        importTag:   importTag || null,
        importType,
      },
      { jobId }
    );

    return res.status(202).json({
      message: "Import queued — poll /import/:jobId for progress",
      jobId:   job.id,
    });

  } catch (err) {
    // If we fail to enqueue, clean up the uploaded file
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    return res.status(500).json({ message: err.message });
  }
};

/**
 * GET /api/fans/import/:jobId
 *
 * Returns the current state of an import job.
 * The frontend polls this every 2s and renders a progress bar.
 *
 * Possible states: waiting | active | completed | failed
 */
export const getImportStatus = async (req, res) => {
  const { jobId } = req.params;

  try {
    const job = await importQueue.getJob(jobId);

    if (!job) {
      return res.status(404).json({ message: "Job not found" });
    }

    const state    = await job.getState();   // waiting | active | completed | failed
    const progress = job.progress || {};     // { phase, percent, message, stats }

    // Job is done — return the final result stored by the worker
    if (state === "completed") {
      return res.json({
        state,
        progress: { phase: "done", percent: 100 },
        result:   job.returnvalue, // { stats: { created, updated, merged }, totalRows }
      });
    }

    if (state === "failed") {
      return res.json({
        state,
        error: job.failedReason,
      });
    }

    return res.json({ state, progress });

  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};