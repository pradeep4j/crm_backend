// middlewares/upload.js

import multer from "multer";
import path from "path";
import fs from "fs";

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  if (ext === ".xlsx" || ext === ".xls" || ext === ".csv") {
    cb(null, true);
  } else {
    cb(new Error("Only Excel or CSV files allowed"), false);
  }
};

// ── Default: memory (used everywhere except Zoho queue) ──────────────────────
export const uploadMemory = multer({ 
  storage: multer.memoryStorage(), 
  fileFilter 
});

// ── Disk: only used for the Zoho background import route ─────────────────────
// Worker needs a real file path — memoryStorage doesn't give us one.
const UPLOAD_DIR = path.resolve("uploads/imports");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const uploadDisk = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename:    (_req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
      cb(null, `${Date.now()}_${safe}`);
    },
  }),
  fileFilter,
  limits: { fileSize: 60 * 1024 * 1024 }, // 50 MB
});