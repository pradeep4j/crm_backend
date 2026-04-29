"""
clean_mgl.py

Usage:
    python3 scripts/clean_mgl.py <input.csv> <output_cleaned.csv> <report.txt>

Reads a raw MGL export and writes a cleaned CSV whose columns match the
clean_crm.py output schema exactly, so import_worker.js / mapZohoRowToFan
can process it without any changes.

Output columns (same as clean_crm.py):
    record_id, name, email, phone, locations, lead_source, gender,
    dob, status, email_opt_in, sms_opt_in, tags, secondary_email,
    import_flags, created_at, modified_at
"""

import csv
import re
import sys
from datetime import datetime

# ── Output schema ─────────────────────────────────────────────────────────────

OUTPUT_FIELDS = [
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
]

# ── Phone normalisation ───────────────────────────────────────────────────────

def normalise_phone(raw: str) -> str:
    """
    Normalise an MGL phone number to E.164.

    Handles:
      614xxxxxxxx   → +614xxxxxxxx  (most common: AU mobile without +)
      61xxxxxxxxx   → +61xxxxxxxxx  (other AU without +)
      04xxxxxxxx    → +614xxxxxxxx  (AU local mobile)
      0x xxxxxxxx   → +61x xxxxxxxx (other AU local)
      +xx...        → kept as-is after stripping spaces
    """
    if not raw:
        return ""

    # Strip whitespace, dashes, parens
    p = re.sub(r"[\s\-\(\)]", "", raw.strip())

    if not p:
        return ""

    # Already E.164
    if p.startswith("+"):
        return p

    # AU local mobile: 04xxxxxxxx → +614xxxxxxxx
    if re.match(r"^04\d{8}$", p):
        return "+61" + p[1:]

    # AU local other: 0x... → +61x...
    if p.startswith("0"):
        return "+61" + p[1:]

    # 61x without + (most MGL rows)
    if p.startswith("61") and len(p) >= 10:
        return "+" + p

    # Fallback — return as-is with + if it looks numeric
    if p.isdigit():
        return "+" + p

    return p


# ── DOB normalisation ─────────────────────────────────────────────────────────

_DOB_FORMATS = [
    "%d-%b-%Y",   # 25-Apr-1990  (most common in MGL)
    "%d/%m/%Y",   # 25/04/1990
    "%Y-%m-%d",   # 1990-04-25
    "%d-%m-%Y",   # 25-04-1990
    "%d %b %Y",   # 25 Apr 1990
]

def normalise_dob(raw: str) -> str:
    if not raw or not raw.strip():
        return ""
    raw = raw.strip()
    for fmt in _DOB_FORMATS:
        try:
            return datetime.strptime(raw, fmt).strftime("%Y-%m-%d")
        except ValueError:
            pass
    return ""   # unparseable — leave blank rather than corrupt


# ── Gender normalisation ──────────────────────────────────────────────────────

def normalise_gender(raw: str) -> str:
    v = raw.strip().upper()
    return {"M": "male", "F": "female"}.get(v, raw.strip().lower() if raw.strip() else "")


# ── Opt-in logic ──────────────────────────────────────────────────────────────
# MGL stores opt-OUT flags (0 = not opted out = IS opted in).

def opt_in_from_opt_out(raw: str) -> str:
    """'0' → '1' (opted in),  '1' → '0' (opted out),  '' → ''"""
    v = raw.strip()
    if v == "0":
        return "1"
    if v == "1":
        return "0"
    return ""


# ── Row transformer ───────────────────────────────────────────────────────────

def transform(row: dict) -> dict | None:
    """
    Map one MGL row dict → cleaned output dict.
    Returns None if the row has neither email nor phone (skip it).
    """
    flags: list[str] = []

    # ── Identity ──────────────────────────────────────────────────────────────
    first = row.get("Name", "").strip()
    last  = row.get("Last Name", "").strip()
    name  = " ".join(filter(None, [first, last]))

    email = row.get("Email", "").strip().lower()

    raw_phone = row.get("Mobile", "").strip()
    phone     = normalise_phone(raw_phone)
    if raw_phone and not phone:
        flags.append("phone_unparseable")

    if not email and not phone:
        return None   # nothing to identify this contact

    # ── Location ──────────────────────────────────────────────────────────────
    # MGL has Suburb / State / Postcode (all empty in the sample files,
    # but we handle them gracefully if present).
    suburb   = row.get("Suburb",  "").strip()
    state    = row.get("State",   "").strip()
    postcode = row.get("Postcode","").strip()

    location_parts = [p for p in [suburb, state, postcode] if p]
    locations = "|".join(location_parts) if location_parts else ""

    # ── DOB ───────────────────────────────────────────────────────────────────
    raw_dob = row.get("DOB", "").strip()
    dob     = normalise_dob(raw_dob)
    if raw_dob and not dob:
        flags.append("dob_unparseable")

    # ── Consent ───────────────────────────────────────────────────────────────
    email_opt_in = opt_in_from_opt_out(row.get("email_opt_out", ""))
    sms_opt_in   = opt_in_from_opt_out(row.get("sms_opt_out",   ""))

    # ── Timestamps ────────────────────────────────────────────────────────────
    created_at  = row.get("Signup Date",  "").strip()
    modified_at = row.get("Last Updated", "").strip()

    # ── Member number → tags ─────────────────────────────────────────────────
    member_number = row.get("MemberNumber", "").strip()
    tags = f"member:{member_number}" if member_number else ""

    return {
        "record_id":      row.get("MemberNumber", "").strip(),   # closest MGL equivalent
        "name":           name,
        "email":          email,
        "phone":          phone,
        "locations":      locations,
        "lead_source":    "mgl",
        "gender":         normalise_gender(row.get("Sex", "")),
        "dob":            dob,
        "status":         "mgl_import",
        "email_opt_in":   email_opt_in,
        "sms_opt_in":     sms_opt_in,
        "tags":           tags,
        "secondary_email": "",
        "import_flags":   "|".join(flags),
        "created_at":     created_at,
        "modified_at":    modified_at,
    }


# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    if len(sys.argv) != 4:
        print("Usage: clean_mgl.py <input.csv> <output.csv> <report.txt>", file=sys.stderr)
        sys.exit(1)

    input_path, output_path, report_path = sys.argv[1], sys.argv[2], sys.argv[3]

    stats = {
        "total":    0,
        "written":  0,
        "skipped":  0,   # no email + no phone
        "flagged":  0,   # written but had import_flags
    }

    with (
        open(input_path,  "r", newline="", encoding="utf-8-sig") as fin,
        open(output_path, "w", newline="", encoding="utf-8")     as fout,
        open(report_path, "w",             encoding="utf-8")     as frep,
    ):
        reader = csv.DictReader(fin)
        writer = csv.DictWriter(fout, fieldnames=OUTPUT_FIELDS)
        writer.writeheader()

        for i, row in enumerate(reader, start=2):   # row 1 = header
            stats["total"] += 1
            cleaned = transform(row)

            if cleaned is None:
                stats["skipped"] += 1
                frep.write(f"row {i}: SKIP — no email or phone\n")
                continue

            writer.writerow(cleaned)
            stats["written"] += 1

            if cleaned["import_flags"]:
                stats["flagged"] += 1
                frep.write(f"row {i}: FLAGS={cleaned['import_flags']} | raw_phone={row.get('Mobile','')} | raw_dob={row.get('DOB','')}\n")

    # Summary at end of report
    with open(report_path, "a", encoding="utf-8") as frep:
        frep.write("\n--- SUMMARY ---\n")
        for k, v in stats.items():
            frep.write(f"{k}: {v}\n")

    print(f"[clean_mgl] {stats['written']} written, {stats['skipped']} skipped, {stats['flagged']} flagged")
    sys.exit(0)


if __name__ == "__main__":
    main()