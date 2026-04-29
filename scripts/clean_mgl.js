/**
 * clean_mgl.js
 *
 * Usage:
 *     node scripts/clean_mgl.js <input.csv> <output_cleaned.csv> <report.txt>
 *
 * Reads a raw MGL export and writes a cleaned CSV whose columns match the
 * clean_crm.js output schema exactly, so import_worker.js / mapZohoRowToFan
 * can process it without any changes.
 *
 * Output columns (same as clean_crm.js):
 *     record_id, name, email, phone, locations, lead_source, gender,
 *     dob, status, email_opt_in, sms_opt_in, tags, secondary_email,
 *     import_flags, created_at, modified_at
 */

import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import csvParser from "csv-parser";

// ── Output schema ─────────────────────────────────────────────────────────────

const OUTPUT_FIELDS = [
    "record_id",
    "name",
    "email",
    "phone",
    "locations",
    "lead_source",
    "gender",
    "dob",
    "status",
    "email_opt_in",
    "sms_opt_in",
    "tags",
    "secondary_email",
    "import_flags",
    "created_at",
    "modified_at",
];

// ── Phone normalisation ───────────────────────────────────────────────────────

function normalisePhone(raw) {
    if (!raw) return "";

    let p = raw.trim().replace(/[\s\-\(\)]/g, "");
    if (!p) return "";

    if (p.startsWith("+")) return p;

    if (/^04\d{8}$/.test(p)) return "+61" + p.slice(1);

    if (p.startsWith("0")) return "+61" + p.slice(1);

    if (p.startsWith("61") && p.length >= 10) return "+" + p;

    if (/^\d+$/.test(p)) return "+" + p;

    return p;
}

// ── DOB normalisation ─────────────────────────────────────────────────────────

const MONTH_ABBR = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function _ymd(y, m, d) {
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return "";
    if (m < 1 || m > 12 || d < 1 || d > 31) return "";
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return "";
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function normaliseDob(raw) {
    if (!raw || !raw.trim()) return "";
    const s = raw.trim();

    // %d-%b-%Y  e.g. 25-Apr-1990
    let m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
    if (m) {
        const mon = MONTH_ABBR[m[2].toLowerCase()];
        const r = mon ? _ymd(+m[3], mon, +m[1]) : "";
        if (r) return r;
    }

    // %d/%m/%Y
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) {
        const r = _ymd(+m[3], +m[2], +m[1]);
        if (r) return r;
    }

    // %Y-%m-%d
    m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) {
        const r = _ymd(+m[1], +m[2], +m[3]);
        if (r) return r;
    }

    // %d-%m-%Y
    m = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
    if (m) {
        const r = _ymd(+m[3], +m[2], +m[1]);
        if (r) return r;
    }

    // %d %b %Y   e.g. 25 Apr 1990
    m = s.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
    if (m) {
        const mon = MONTH_ABBR[m[2].toLowerCase()];
        const r = mon ? _ymd(+m[3], mon, +m[1]) : "";
        if (r) return r;
    }

    return "";
}

// ── Gender normalisation ──────────────────────────────────────────────────────

function normaliseGender(raw) {
    const v = raw.trim().toUpperCase();
    if (v === "M") return "male";
    if (v === "F") return "female";
    return raw.trim() ? raw.trim().toLowerCase() : "";
}

// ── Opt-in logic ──────────────────────────────────────────────────────────────
// MGL stores opt-OUT flags (0 = not opted out = IS opted in).

function optInFromOptOut(raw) {
    const v = raw.trim();
    if (v === "0") return "1";
    if (v === "1") return "0";
    return "";
}

// ── Row transformer ───────────────────────────────────────────────────────────

function transform(row) {
    const flags = [];

    const first = (row["Name"] || "").trim();
    const last  = (row["Last Name"] || "").trim();
    const name  = [first, last].filter(Boolean).join(" ");

    const email = (row["Email"] || "").trim().toLowerCase();

    const raw_phone = (row["Mobile"] || "").trim();
    const phone     = normalisePhone(raw_phone);
    if (raw_phone && !phone) flags.push("phone_unparseable");

    if (!email && !phone) return null;

    const suburb   = (row["Suburb"]   || "").trim();
    const state    = (row["State"]    || "").trim();
    const postcode = (row["Postcode"] || "").trim();

    const locationParts = [suburb, state, postcode].filter(Boolean);
    const locations = locationParts.length ? locationParts.join("|") : "";

    const raw_dob = (row["DOB"] || "").trim();
    const dob     = normaliseDob(raw_dob);
    if (raw_dob && !dob) flags.push("dob_unparseable");

    const email_opt_in = optInFromOptOut(row["email_opt_out"] || "");
    const sms_opt_in   = optInFromOptOut(row["sms_opt_out"]   || "");

    const created_at  = (row["Signup Date"]  || "").trim();
    const modified_at = (row["Last Updated"] || "").trim();

    const member_number = (row["MemberNumber"] || "").trim();
    const tags = member_number ? `member:${member_number}` : "";

    return {
        record_id:       (row["MemberNumber"] || "").trim(),
        name:            name,
        email:           email,
        phone:           phone,
        locations:       locations,
        lead_source:     "mgl",
        gender:          normaliseGender(row["Sex"] || ""),
        dob:             dob,
        status:          "mgl_import",
        email_opt_in:    email_opt_in,
        sms_opt_in:      sms_opt_in,
        tags:            tags,
        secondary_email: "",
        import_flags:    flags.join("|"),
        created_at:      created_at,
        modified_at:     modified_at,
    };
}

// ── CSV helpers ───────────────────────────────────────────────────────────────

function readCsv(filePath) {
    return new Promise((resolve, reject) => {
        const rows = [];
        fs.createReadStream(filePath)
            .pipe(csvParser({ mapHeaders: ({ header }) => header.replace(/^﻿/, "") }))
            .on("data", row => rows.push(row))
            .on("end", () => resolve(rows))
            .on("error", reject);
    });
}

function csvEscape(val) {
    if (val === null || val === undefined) return "";
    const s = String(val);
    if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
    const argv = process.argv.slice(2);
    if (argv.length !== 3) {
        console.error("Usage: clean_mgl.js <input.csv> <output.csv> <report.txt>");
        process.exit(1);
    }

    const [inputPath, outputPath, reportPath] = argv;

    const stats = {
        total:    0,
        written:  0,
        skipped:  0,
        flagged:  0,
    };

    const rows = await readCsv(inputPath);

    const fout = fs.createWriteStream(outputPath, { encoding: "utf-8" });
    const frep = fs.createWriteStream(reportPath, { encoding: "utf-8" });

    fout.write(OUTPUT_FIELDS.map(csvEscape).join(",") + "\n");

    let i = 1; // header is row 1
    for (const row of rows) {
        i += 1;
        stats.total += 1;
        const cleaned = transform(row);

        if (cleaned === null) {
            stats.skipped += 1;
            frep.write(`row ${i}: SKIP — no email or phone\n`);
            continue;
        }

        fout.write(OUTPUT_FIELDS.map(f => csvEscape(cleaned[f])).join(",") + "\n");
        stats.written += 1;

        if (cleaned.import_flags) {
            stats.flagged += 1;
            frep.write(`row ${i}: FLAGS=${cleaned.import_flags} | raw_phone=${row["Mobile"] || ""} | raw_dob=${row["DOB"] || ""}\n`);
        }
    }

    fout.end();
    frep.write("\n--- SUMMARY ---\n");
    for (const [k, v] of Object.entries(stats)) {
        frep.write(`${k}: ${v}\n`);
    }
    frep.end();

    await Promise.all([
        new Promise(r => fout.on("finish", r)),
        new Promise(r => frep.on("finish", r)),
    ]);

    console.log(`[clean_mgl] ${stats.written} written, ${stats.skipped} skipped, ${stats.flagged} flagged`);
    process.exit(0);
}

export {
    OUTPUT_FIELDS,
    normalisePhone,
    normaliseDob,
    normaliseGender,
    optInFromOptOut,
    transform,
};

const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
    main().catch(err => { console.error(err); process.exit(1); });
}
