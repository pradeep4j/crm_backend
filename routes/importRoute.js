import express from 'express'
import { uploadMemory, uploadDisk } from '../utils/multer.js'
import { getImportStatus, importFansFromCSV } from '../controllers/import.controller.js';
import path from 'path';
import fs from 'fs';
const router = express.Router()

const uploadDir = path.resolve("uploads/imports");
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
 
// ── Routes ────────────────────────────────────────────────────────────────────
 
// Enqueue an import job — returns 202 + jobId immediately
router.post("/:organizationId/csv", uploadDisk.single("file"), importFansFromCSV);
 
// Poll job status — frontend hits this every 2s
router.get("/jobs/:jobId", getImportStatus);

export default router