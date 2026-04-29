/**
 * clean_crm.js  —  Zoho CRM export cleaner
 *
 * Usage:
 *     node clean_crm.js <input.csv> <output_clean.csv> [report.txt]
 */

import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import csvParser from "csv-parser";

const DEFAULT_CC = "61";
const MIN_NAME_LEN = 3;
const JUNK_NO_VOWEL_THRESHOLD = 4;

function logInfo(msg, ...args) {
    const ts = new Date().toTimeString().slice(0, 8);
    console.log(`${ts} [INFO] ${msg}`, ...args);
}

const stats = {
    total: 0,
    justcall_emails_cleared: 0,
    phones_extracted_from_name: 0,
    emails_extracted_from_name: 0,
    names_normalised: 0,
    names_flagged_low_quality: 0,
    phones_normalised: 0,
    phones_invalid_cleared: 0,
    duplicates_removed: 0,
    no_identity: 0,
    output_rows: 0,
    sample_issues: [],
};

const KNOWN_CCS = ["356","852","353","358","354","372","371","370","61","65","64","91","44","49","33","81","86","1"];

function normalisePhone(raw, defaultCc = DEFAULT_CC) {
    if (!raw) return null;
    const digits = raw.trim().replace(/[^\d]/g, "");
    if (!digits || digits.length < 7 || digits.length > 15) return null;
    for (const cc of KNOWN_CCS) {
        if (digits.startsWith(cc)) {
            const local = digits.slice(cc.length);
            if (local.length >= 6) return `+${cc}${local}`;
        }
    }
    if (digits.startsWith("0") && digits.length >= 9) {
        return `+${defaultCc}${digits.slice(1)}`;
    }
    if (digits.length >= 7) return `+${defaultCc}${digits}`;
    return null;
}

const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/;
const EMAIL_RE_GLOBAL = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/;
const EMAIL_RE_FULL = /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/;
const JUSTCALL = "@justcall.io";

function isJustcall(email) {
    return email.trim().toLowerCase().endsWith(JUSTCALL);
}

function extractEmail(text) {
    const m = text.match(EMAIL_RE_GLOBAL);
    if (m) {
        const c = m[0].toLowerCase();
        if (!isJustcall(c)) return c;
    }
    return null;
}

function normaliseEmail(raw) {
    if (!raw) return null;
    const e = raw.trim().toLowerCase();
    return e && EMAIL_RE_FULL.test(e) ? e : null;
}

const PHONE_IN_NAME_RE = /^\+?\s*[\d\s\-\(\)]{6,}$/;
const VOWELS = new Set(["a","e","i","o","u","A","E","I","O","U"]);
const PLACEHOLDER_NAMES = new Set([
    "new justcall contact","justcall contact","unknown","n/a","na","none","test","noname"
]);

function isPhoneInName(name) { return PHONE_IN_NAME_RE.test(name.trim()); }
function isEmailInName(name) { return EMAIL_RE_GLOBAL.test(name); }

function isLowQuality(name) {
    name = name.trim();
    if (name.length < MIN_NAME_LEN) return true;
    if (PLACEHOLDER_NAMES.has(name.toLowerCase())) return true;
    const letters = name.replace(/[^a-zA-Z]/g, "");
    if (letters.length > JUNK_NO_VOWEL_THRESHOLD && ![...letters].some(c => VOWELS.has(c))) return true;
    const words = name.toLowerCase().split(/\s+/);
    if (words.length >= 2 && new Set(words).size < words.length) return true;
    return false;
}

function capitalize(w) {
    if (!w) return w;
    return w[0].toUpperCase() + w.slice(1).toLowerCase();
}

function isUpperWord(w) {
    return w === w.toUpperCase() && w !== w.toLowerCase();
}

function titleCase(name) {
    return name.trim().split(/\s+/).map(w =>
        (isUpperWord(w) && w.length <= 3) ? w : capitalize(w)
    ).join(" ");
}

// ---------------------------------------------------------------------------
// Location normalisation
// ---------------------------------------------------------------------------

function _cleanStr(val) {
    if (!val) return "";
    return String(val).trim().replace(/\s+/g, " ");
}

function titleStr(s) {
    // Mimic Python str.title()
    return s.replace(/\w[\w']*/g, w => w[0].toUpperCase() + w.slice(1).toLowerCase());
}

// city key (lowercase) → [canonical_city, state, country]
const CITY_CANON = {
    "melbourne":                ["Melbourne", "Victoria", "Australia"],
    "melb":                     ["Melbourne", "Victoria", "Australia"],
    "mel":                      ["Melbourne", "Victoria", "Australia"],
    "melbone":                  ["Melbourne", "Victoria", "Australia"],
    "melburone":                ["Melbourne", "Victoria", "Australia"],
    "0_melbourne":              ["Melbourne", "Victoria", "Australia"],
    "melbourne city australia": ["Melbourne", "Victoria", "Australia"],
    "melbourne, australia":     ["Melbourne", "Victoria", "Australia"],
    "melbourne victoria":       ["Melbourne", "Victoria", "Australia"],
    "melbourne/ vic":           ["Melbourne", "Victoria", "Australia"],
    "currently in melbourne":   ["Melbourne", "Victoria", "Australia"],
    "melbourne airport":        ["Melbourne", "Victoria", "Australia"],
    "port melbourne":           ["Melbourne", "Victoria", "Australia"],
    "south melbourne":          ["Melbourne", "Victoria", "Australia"],
    "east melbourne":           ["Melbourne", "Victoria", "Australia"],
    "north melbourne":          ["Melbourne", "Victoria", "Australia"],
    "west melbourne":           ["Melbourne", "Victoria", "Australia"],
    "wollert, melbourne":       ["Melbourne", "Victoria", "Australia"],
    "preston, melbourne":       ["Melbourne", "Victoria", "Australia"],
    "sydney":                   ["Sydney", "New South Wales", "Australia"],
    "sydeny":                   ["Sydney", "New South Wales", "Australia"],
    "0_sydney":                 ["Sydney", "New South Wales", "Australia"],
    "sydney australia":         ["Sydney", "New South Wales", "Australia"],
    "sydney, australia":        ["Sydney", "New South Wales", "Australia"],
    "sydney bankstown":         ["Sydney", "New South Wales", "Australia"],
    "bankstown sydney":         ["Sydney", "New South Wales", "Australia"],
    "sydney pagewood":          ["Sydney", "New South Wales", "Australia"],
    "sydney nsw":               ["Sydney", "New South Wales", "Australia"],
    "singapore":                ["Singapore", "", "Singapore"],
    "singapore city":           ["Singapore", "", "Singapore"],
    "central singapore":        ["Singapore", "", "Singapore"],
    "adelaide":                 ["Adelaide", "South Australia", "Australia"],
    "brisbane":                 ["Brisbane", "Queensland", "Australia"],
    "perth":                    ["Perth", "Western Australia", "Australia"],
    "gold coast":               ["Gold Coast", "Queensland", "Australia"],
    "canberra":                 ["Canberra", "Australian Capital Territory", "Australia"],
    "darwin":                   ["Darwin", "Northern Territory", "Australia"],
    "hobart":                   ["Hobart", "Tasmania", "Australia"],
    "geelong":                  ["Geelong", "Victoria", "Australia"],
    "newcastle":                ["Newcastle", "New South Wales", "Australia"],
    "wollongong":               ["Wollongong", "New South Wales", "Australia"],
    "auckland":                 ["Auckland", "Auckland", "New Zealand"],
    "wellington":               ["Wellington", "", "New Zealand"],
    "christchurch":             ["Christchurch", "", "New Zealand"],
};

const STATE_CANON = {
    "vic":                          ["Victoria", "Australia"],
    "victoria":                     ["Victoria", "Australia"],
    "nsw":                          ["New South Wales", "Australia"],
    "new south wales":              ["New South Wales", "Australia"],
    "new south wales, australia":   ["New South Wales", "Australia"],
    "qld":                          ["Queensland", "Australia"],
    "queensland":                   ["Queensland", "Australia"],
    "sa":                           ["South Australia", "Australia"],
    "south australia":              ["South Australia", "Australia"],
    "wa":                           ["Western Australia", "Australia"],
    "western australia":            ["Western Australia", "Australia"],
    "tas":                          ["Tasmania", "Australia"],
    "tasmania":                     ["Tasmania", "Australia"],
    "act":                          ["Australian Capital Territory", "Australia"],
    "australian capital territory": ["Australian Capital Territory", "Australia"],
    "nt":                           ["Northern Territory", "Australia"],
    "northern territory":           ["Northern Territory", "Australia"],
    "australia":                    ["", "Australia"],
    "auckland":                     ["Auckland", "New Zealand"],
    "new zealand":                  ["", "New Zealand"],
    "tauranga":                     ["Bay Of Plenty", "New Zealand"],
    "sg":                           ["", "Singapore"],
    "singapore":                    ["", "Singapore"],
    "central":                      ["Central", "Singapore"],
    "central singapore":            ["Central", "Singapore"],
    "north east":                   ["North East", "Singapore"],
    "north west":                   ["North West", "Singapore"],
    "south east":                   ["South East", "Singapore"],
    "south west":                   ["South West", "Singapore"],
};

const STATE_IS_CITY = {
    "sydney":            ["Sydney", "New South Wales", "Australia"],
    "sydney, australia": ["Sydney", "New South Wales", "Australia"],
    "sydney nsw":        ["Sydney", "New South Wales", "Australia"],
    "melbourne":         ["Melbourne", "Victoria", "Australia"],
    "hyderabad":         ["Hyderabad", "Telangana", "India"],
    "mumbai":            ["Mumbai", "Maharashtra", "India"],
    "delhi":             ["Delhi", "Delhi", "India"],
};

const STATE_JUNK = new Set([
    "0", "1", "m", "na", "n/a", "none", "please choose...", "video",
    "new", "col", "ex", "nd", "on", "nc", "tx", "fl", "ga", "ma",
    "pa", "va", "ca", "nj", "uk", "il", "oh",
]);

function normaliseLocation(raw) {
    if (!raw) return "";
    const key = _cleanStr(raw).toLowerCase();
    const canon = CITY_CANON[key];
    return canon ? canon[0] : titleStr(_cleanStr(raw));
}

function extractLocation(row) {
    const raw_city_in    = _cleanStr(row["Mailing City"]    || row["Other City"]);
    const raw_state      = _cleanStr(row["Mailing State"]   || row["Other State"]);
    const raw_country    = _cleanStr(row["Mailing Country"] || row["Other Country"]);

    let city    = "";
    let state   = "";
    let country = raw_country ? titleStr(raw_country.trim()) : "";

    let raw_city = raw_city_in;

    if (raw_city) {
        let city_key = raw_city.toLowerCase();

        if (raw_city.includes(",") && !(city_key in CITY_CANON)) {
            const parts = raw_city.split(",").map(p => p.trim());
            const matched = [...parts].reverse().find(p => p.toLowerCase() in CITY_CANON);
            raw_city = matched || parts[0];
            city_key = raw_city.toLowerCase();
        }

        for (const suffix of [" nsw", " vic", " qld", " sa", " wa", " act",
                              " australia", " new south wales"]) {
            if (city_key.endsWith(suffix) && !(city_key in CITY_CANON)) {
                raw_city = raw_city.slice(0, raw_city.length - suffix.length).trim();
                city_key = raw_city.toLowerCase();
                break;
            }
        }

        const canon = CITY_CANON[city_key];
        if (canon) {
            const [c0, s, c] = canon;
            city    = c0;
            state   = state   || s;
            country = country || c;
        } else {
            city = titleStr(raw_city);
        }
    }

    if (raw_state) {
        const state_key = raw_state.toLowerCase();

        if (STATE_JUNK.has(state_key)
                || /^[\d/\-]+$/.test(state_key)
                || state_key.startsWith("http")) {
            // discard
        } else if (state_key in STATE_IS_CITY) {
            if (!city) {
                const [c0, s, c] = STATE_IS_CITY[state_key];
                city    = c0;
                state   = state   || s;
                country = country || c;
            }
        } else if (state_key in STATE_CANON) {
            const [s, c] = STATE_CANON[state_key];
            state   = state   || s;
            country = country || c;
        } else if (raw_state.includes(",")) {
            for (const part of raw_state.split(",")) {
                const pk = part.trim().toLowerCase();
                if (pk in STATE_CANON) {
                    const [s, c] = STATE_CANON[pk];
                    state   = state   || s;
                    country = country || c;
                    break;
                }
            }
        } else {
            state = state || titleStr(raw_state.trim());
        }
    }

    return {
        city:    city.trim(),
        state:   state.trim(),
        country: country.trim(),
    };
}

const CUSTOM_SRC_RE = /^Custom\((.+)\)$/i;

const STATUS_MAP = {
    "new": "zoho_import",
    "contacted": "contacted",
    "interested": "interested",
    "not interested": "not_interested",
};

const SOURCE_MAP = {
    "chat": "chat",
    "cold call": "cold_call",
    "custom(tixmojo development server)": "custom_dev",
    "custom(tixmojo)": "custom",
    "eventbrite": "eventbrite",
    "facebook ads": "facebook_ads",
    "meta ads": "meta_ads",
    "web mail": "web_mail",
    "website": "website",
    "whatsapp": "whatsapp",
};

function normaliseStatus(raw) {
    if (!raw) return "zoho_import";
    return STATUS_MAP[raw.trim().toLowerCase()] || "imported";
}

function normaliseLeadSource(raw) {
    if (!raw) return "";
    let raw_clean = raw.trim().toLowerCase();
    const m = raw.trim().match(CUSTOM_SRC_RE);
    if (m) {
        const inner = m[1].trim().toLowerCase();
        raw_clean = `custom(${inner})`;
    }
    return SOURCE_MAP[raw_clean] || raw_clean.replace(/ /g, "_");
}

function parseDate(val) {
    if (!val) return null;
    const s = val.trim();
    // %Y-%m-%d
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) {
        const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
        if (!isNaN(d)) return d;
    }
    // %d/%m/%Y
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) {
        const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
        if (!isNaN(d)) return d;
        // fallback %m/%d/%Y
        const d2 = new Date(Date.UTC(+m[3], +m[1] - 1, +m[2]));
        if (!isNaN(d2)) return d2;
    }
    return null;
}

function formatYmd(d) {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

function parseBool(val) {
    return ["yes", "true", "1", "opt in", "opt-in"].includes(String(val).trim().toLowerCase());
}

// ---------------------------------------------------------------------------
// Categories → locations helpers
// ---------------------------------------------------------------------------

const CATEGORY_LOCATION_MAP = {
    "adelaide":        { city: "Adelaide",  state: "South Australia",              country: "Australia" },
    "brisbane":        { city: "Brisbane",  state: "Queensland",                   country: "Australia" },
    "melbourne":       { city: "Melbourne", state: "Victoria",                     country: "Australia" },
    "melton":          { city: "Melton",    state: "Victoria",                     country: "Australia" },
    "melton south":    { city: "Melton",    state: "Victoria",                     country: "Australia" },
    "sydney":          { city: "Sydney",    state: "New South Wales",              country: "Australia" },
    "perth":           { city: "Perth",     state: "Western Australia",            country: "Australia" },
    "canberra":        { city: "Canberra",  state: "Australian Capital Territory", country: "Australia" },
    "darwin":          { city: "Darwin",    state: "Northern Territory",           country: "Australia" },
    "auckland":        { city: "Auckland",  state: "Auckland",                     country: "New Zealand" },
    "singapore":       { city: "Singapore", state: "",                             country: "Singapore" },
    "new south wales": { city: "",          state: "New South Wales",              country: "Australia" },
    "nsw":             { city: "",          state: "New South Wales",              country: "Australia" },
    "queensland":      { city: "",          state: "Queensland",                   country: "Australia" },
    "pyrmont":         { city: "Pyrmont",   state: "New South Wales",              country: "Australia" },
    "bc sydney":       { city: "Sydney",    state: "New South Wales",              country: "Australia" },
};

const CATEGORY_NON_LOCATION = new Set([
    "promoter", "bc newsletter", "bc sydney", "bc", "blanks", "",
]);

function _parseCategoryLocations(raw) {
    if (!raw) return [];
    const results = [];
    for (const tokenRaw of raw.split(",")) {
        const token = tokenRaw.trim().toLowerCase();
        if (CATEGORY_NON_LOCATION.has(token)) continue;
        const loc = CATEGORY_LOCATION_MAP[token];
        if (loc) results.push({ ...loc });
    }
    return results;
}

function serialiseLocations(locs) {
    const parts = [];
    for (const loc of locs) {
        const fields = Object.entries(loc)
            .filter(([_, v]) => v)
            .map(([k, v]) => `${k}:${v}`)
            .join("|");
        if (fields) parts.push(fields);
    }
    return parts.join(";");
}

function deserialiseLocations(s) {
    if (!s) return [];
    const result = [];
    for (const entry of s.split(";")) {
        const loc = {};
        for (const pair of entry.split("|")) {
            if (pair.includes(":")) {
                const idx = pair.indexOf(":");
                loc[pair.slice(0, idx)] = pair.slice(idx + 1);
            }
        }
        if (Object.keys(loc).length) result.push(loc);
    }
    return result;
}

function _normaliseLeadsRow(row) {
    const mapped = { ...row };
    if ("Lead Name" in row && !("Contact Name" in row)) {
        mapped["Contact Name"] = row["Lead Name"] || "";
    }
    for (const [plain, mailing] of [["City","Mailing City"], ["State","Mailing State"], ["Country","Mailing Country"]]) {
        if (plain in row && !(mailing in row)) {
            mapped[mailing] = row[plain] || "";
        }
    }
    if ("Date Of Birth" in row && !("Date of Birth" in row)) {
        mapped["Date of Birth"] = row["Date Of Birth"] || "";
    }
    if ("Last Update" in row && !("Modified Time" in row)) {
        mapped["Modified Time"] = row["Last Update"] || "";
    }
    if (!("Email OPT" in mapped)) mapped["Email OPT"] = "";
    return mapped;
}

function _isLeadsFile(rows) {
    if (!rows.length) return false;
    return "Lead Name" in rows[0] || "Is Converted" in rows[0];
}

function processRow(row) {
    const record_id  = (row["Record Id"] || "").trim();
    const raw_name   = (row["Contact Name"] || "").trim();
    const raw_email  = (row["Email"] || "").trim();
    const raw_mobile = (row["Mobile"] || "").trim();
    const created    = (row["Created Time"] || "").trim();
    const modified   = (row["Modified Time"] || "").trim();
    let   gender     = (row["Gender"] || "").trim();
    const first      = (row["First Name"] || "").trim();
    const last       = (row["Last Name"] || "").trim();
    const secondary_email = normaliseEmail((row["Secondary Email"] || "").trim());

    const raw_email_opt_out = (row["Email Opt Out"] || "").trim();
    const raw_email_opt_in  = (row["Email OPT"] || "").trim();
    let email_opt;
    if (raw_email_opt_in) {
        email_opt = parseBool(raw_email_opt_in);
    } else {
        email_opt = !parseBool(raw_email_opt_out);
    }

    const sms_opt = parseBool((row["SMS OPT"] || "").trim());
    const tags = (row["Tag"] || "").split(",").map(t => t.trim()).filter(t => t);

    const categories_raw = (row["Categories"] || "").trim();
    const category_locations = _parseCategoryLocations(categories_raw);

    const status = normaliseStatus(
        (row["Lead Status"] || "").trim() || (row["Status"] || "").trim()
    );
    const dob = parseDate((row["Date of Birth"] || "").trim());

    const GENDER_MAP = { "m": "male", "male": "male", "f": "female", "female": "female" };
    gender = GENDER_MAP[gender.toLowerCase()] || "";

    let phone = null;
    let email = null;
    let name  = null;
    const flags = [];

    if (first || last) {
        name = `${first} ${last}`.trim();
    }

    if (raw_email) {
        if (isJustcall(raw_email)) {
            const extracted_phone = normalisePhone(raw_email.split("@")[0]);
            if (extracted_phone && !phone) phone = extracted_phone;
            stats.justcall_emails_cleared += 1;
            flags.push("justcall_email_cleared");
        } else {
            email = normaliseEmail(raw_email);
            if (!email) flags.push("invalid_email_cleared");
        }
    }

    if (!email && secondary_email) {
        email = secondary_email;
        flags.push("secondary_email_used");
    }

    if (raw_name) {
        if (isPhoneInName(raw_name)) {
            const extracted = normalisePhone(raw_name);
            if (extracted && !phone) phone = extracted;
            stats.phones_extracted_from_name += 1;
            flags.push("phone_extracted_from_name");
            name = null;
        } else if (isEmailInName(raw_name)) {
            const extracted_email = extractEmail(raw_name);
            if (extracted_email && !email) {
                email = extracted_email;
                stats.emails_extracted_from_name += 1;
                flags.push("email_extracted_from_name");
            }
            name = null;
        } else {
            if (!name) name = raw_name || null;
        }
    }

    for (const phone_field of ["Mobile", "Phone", "Home Phone"]) {
        const raw = (row[phone_field] || "").trim();
        if (!raw) continue;
        const n = normalisePhone(raw);
        if (n) {
            if (!phone) {
                phone = n;
            } else if (phone !== n && phone_field === "Mobile") {
                phone = n;
                flags.push("phone_conflict_mobile_preferred");
            }
            stats.phones_normalised += 1;
            break;
        } else {
            if (phone_field === "Mobile" && raw) {
                stats.phones_invalid_cleared += 1;
                flags.push("invalid_phone_cleared");
            }
        }
    }

    if (name) {
        if (isLowQuality(name)) {
            stats.names_flagged_low_quality += 1;
            flags.push("low_quality_name");
        } else {
            const normed = titleCase(name);
            if (normed !== name) stats.names_normalised += 1;
            name = normed;
        }
    }

    if (!email && !phone) {
        stats.no_identity += 1;
        flags.push("no_identity");
    }

    const mailing_loc = extractLocation(row);
    let primary_loc, extra_locs;
    if (category_locations.length) {
        primary_loc = category_locations[0];
        if (!primary_loc.state && mailing_loc.state) primary_loc.state = mailing_loc.state;
        if (!primary_loc.country && mailing_loc.country) primary_loc.country = mailing_loc.country;
        extra_locs = category_locations.slice(1);
    } else {
        primary_loc = mailing_loc;
        extra_locs = [];
    }

    const all_locs = [primary_loc, ...extra_locs];
    const locations_str = serialiseLocations(all_locs);

    const out = {
        record_id:       record_id,
        name:            name || "",
        email:           email || "",
        phone:           phone || "",
        secondary_email: secondary_email || "",
        tags:            tags.join("|"),
        locations:       locations_str,
        lead_source:     normaliseLeadSource((row["Lead Source"] || "").trim()),
        status:          status,
        gender:          gender,
        dob:             dob ? formatYmd(dob) : "",
        created_at:      created,
        modified_at:     modified,
        email_opt_in:    email_opt,
        sms_opt_in:      sms_opt,
        import_flags:    flags.join("|"),
    };

    if (flags.length && stats.sample_issues.length < 500) {
        stats.sample_issues.push({
            record_id:      record_id,
            flags:          flags,
            original_name:  raw_name,
            original_email: raw_email,
            original_phone: raw_mobile,
            resolved_email: email || "",
            resolved_phone: phone || "",
        });
    }
    return out;
}

function _parseTs(ts) {
    if (!ts) return new Date(-8640000000000000);
    const s = ts.trim();
    // %Y-%m-%d %H:%M:%S
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2}) (\d{1,2}):(\d{2}):(\d{2})$/);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
    // %d/%m/%Y %H:%M:%S
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2})$/);
    if (m) {
        const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]));
        if (!isNaN(d)) return d;
        const d2 = new Date(Date.UTC(+m[3], +m[1] - 1, +m[2], +m[4], +m[5], +m[6]));
        if (!isNaN(d2)) return d2;
    }
    // %Y-%m-%d
    m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return new Date(-8640000000000000);
}

function deduplicate(rows) {
    const email_map = new Map();
    const phone_map = new Map();
    const kept = [];

    for (const row of rows) {
        const email = row.email;
        const phone = row.phone;

        let match = email ? email_map.get(email) : null;
        if (!match) match = phone ? phone_map.get(phone) : null;

        if (match) {
            stats.duplicates_removed += 1;
            if (_parseTs(row.modified_at) > _parseTs(match.modified_at)) {
                for (const [k, v] of Object.entries(match)) {
                    if (v && !row[k]) row[k] = v;
                }
                Object.assign(match, row);
            } else {
                for (const [k, v] of Object.entries(row)) {
                    if (v && !match[k]) match[k] = v;
                }
            }
            if (email) email_map.set(email, match);
            if (phone) phone_map.set(phone, match);
            continue;
        }

        kept.push(row);
        if (email) email_map.set(email, row);
        if (phone) phone_map.set(phone, row);
    }

    return kept;
}

function pad(s, width, alignRight = false) {
    s = String(s);
    if (s.length >= width) return s;
    const padding = " ".repeat(width - s.length);
    return alignRight ? padding + s : s + padding;
}

function fmtNum(n, width = 10) {
    return pad(Number(n).toLocaleString("en-US"), width, true);
}

function writeReport(filePath, rowsIn, rowsOut) {
    const flagCounter = new Map();
    for (const issue of stats.sample_issues) {
        for (const f of issue.flags) {
            flagCounter.set(f, (flagCounter.get(f) || 0) + 1);
        }
    }

    const lines = [
        "=".repeat(62), "  CRM DATA CLEANING REPORT", "=".repeat(62),
        `  Input rows:                     ${fmtNum(rowsIn)}`,
        `  Output rows (after dedup):      ${fmtNum(rowsOut)}`,
        `  Duplicates removed:             ${fmtNum(stats.duplicates_removed)}`,
        "",
        "── Transformations ───────────────────────────────────────",
        `  JustCall fake emails cleared:   ${fmtNum(stats.justcall_emails_cleared)}`,
        `  Phones extracted from name:     ${fmtNum(stats.phones_extracted_from_name)}`,
        `  Emails extracted from name:     ${fmtNum(stats.emails_extracted_from_name)}`,
        `  Names normalised (casing):      ${fmtNum(stats.names_normalised)}`,
        `  Names flagged low-quality:      ${fmtNum(stats.names_flagged_low_quality)}`,
        `  Phones normalised to E.164:     ${fmtNum(stats.phones_normalised)}`,
        `  Invalid phones cleared:         ${fmtNum(stats.phones_invalid_cleared)}`,
        `  Rows with no identity at all:   ${fmtNum(stats.no_identity)}`,
        "", "── Flag Frequency ────────────────────────────────────────",
    ];
    const sortedFlags = [...flagCounter.entries()].sort((a, b) => b[1] - a[1]);
    for (const [flag, count] of sortedFlags) {
        lines.push(`  ${pad(flag, 42)} ${fmtNum(count, 8)}`);
    }
    lines.push("", "── Sample Flagged Rows (first 20) ────────────────────────");
    for (const issue of stats.sample_issues.slice(0, 20)) {
        lines.push(
            `  [${issue.record_id}]`,
            `    flags:           ${issue.flags.join(", ")}`,
            `    original name:   ${issue.original_name}`,
            `    original email:  ${issue.original_email}`,
            `    original phone:  ${issue.original_phone}`,
            `    resolved email:  ${issue.resolved_email}`,
            `    resolved phone:  ${issue.resolved_phone}`, "",
        );
    }
    lines.push("=".repeat(62));
    fs.writeFileSync(filePath, lines.join("\n"), "utf-8");
    logInfo(`Report written to ${filePath}`);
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
    const s = typeof val === "boolean" ? (val ? "True" : "False") : String(val);
    if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
}

function writeCsv(filePath, rows) {
    if (!rows.length) return;
    const headers = Object.keys(rows[0]);
    const out = fs.createWriteStream(filePath, { encoding: "utf-8" });
    out.write(headers.map(csvEscape).join(",") + "\n");
    for (const row of rows) {
        out.write(headers.map(h => csvEscape(row[h])).join(",") + "\n");
    }
    out.end();
    return new Promise(resolve => out.on("finish", resolve));
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
    const argv = process.argv.slice(2);
    if (argv.length < 2) {
        console.log("Usage: node clean_crm.js <input.csv> <output_clean.csv> [report.txt]");
        process.exit(1);
    }
    const inputPath  = argv[0];
    const outputPath = argv[1];
    const reportPath = argv[2] || "cleaning_report.txt";

    logInfo(`Reading ${inputPath} …`);
    let rawRows = await readCsv(inputPath);
    stats.total = rawRows.length;
    logInfo(`Loaded ${stats.total} rows`);

    const isLeads = _isLeadsFile(rawRows);
    if (isLeads) {
        logInfo("Detected Leads export — normalising schema …");
        rawRows = rawRows.map(r => _normaliseLeadsRow(r));
    }

    logInfo("Cleaning …");
    const cleaned = [];
    for (let i = 0; i < rawRows.length; i++) {
        if (i % 20000 === 0 && i) {
            logInfo(`  … ${i} / ${stats.total}`);
        }
        cleaned.push(processRow(rawRows[i]));
    }

    logInfo("Deduplicating …");
    const deduped = deduplicate(cleaned);
    stats.output_rows = deduped.length;
    logInfo(`Done — ${stats.output_rows} rows kept, ${stats.duplicates_removed} duplicates removed`);

    if (deduped.length) {
        await writeCsv(outputPath, deduped);
        logInfo(`Clean CSV written → ${outputPath}`);
    }

    writeReport(reportPath, stats.total, stats.output_rows);
    console.log(`\n-- Summary -----------------------------------------------`);
    console.log(`  Input rows:       ${fmtNum(stats.total)}`);
    console.log(`  Output rows:      ${fmtNum(stats.output_rows)}`);
    console.log(`  Duplicates cut:   ${fmtNum(stats.duplicates_removed)}`);
    console.log(`  No-identity rows: ${fmtNum(stats.no_identity)}  (kept, flagged)`);
    console.log(`  Report:           ${reportPath}`);
    console.log(`----------------------------------------------------------\n`);
}

export {
    normalisePhone,
    normaliseEmail,
    extractEmail,
    isJustcall,
    isPhoneInName,
    isEmailInName,
    isLowQuality,
    titleCase,
    normaliseLocation,
    extractLocation,
    normaliseStatus,
    normaliseLeadSource,
    parseDate,
    parseBool,
    serialiseLocations,
    deserialiseLocations,
    processRow,
    deduplicate,
    CITY_CANON,
    STATE_CANON,
    STATE_IS_CITY,
    STATE_JUNK,
    CATEGORY_LOCATION_MAP,
    CATEGORY_NON_LOCATION,
    STATUS_MAP,
    SOURCE_MAP,
};

const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
    main().catch(err => { console.error(err); process.exit(1); });
}
