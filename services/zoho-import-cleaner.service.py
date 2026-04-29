"""
clean_crm.py  —  Zoho CRM export cleaner
=========================================
Usage:
    python clean_crm.py <input.csv> <output_clean.csv> [report.txt]

No third-party libraries required — stdlib only.
"""

import sys, re, csv, logging
from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional
from collections import Counter

DEFAULT_CC = "61"
MIN_NAME_LEN = 3
JUNK_NO_VOWEL_THRESHOLD = 4

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s", datefmt="%H:%M:%S")
log = logging.getLogger(__name__)

@dataclass
class Stats:
    total: int = 0
    justcall_emails_cleared: int = 0
    phones_extracted_from_name: int = 0
    emails_extracted_from_name: int = 0
    names_normalised: int = 0
    names_flagged_low_quality: int = 0
    phones_normalised: int = 0
    phones_invalid_cleared: int = 0
    duplicates_removed: int = 0
    no_identity: int = 0
    output_rows: int = 0
    sample_issues: list = field(default_factory=list)

stats = Stats()

KNOWN_CCS = ["356","852","353","358","354","372","371","370","61","65","64","91","44","49","33","81","86","1"]

def normalise_phone(raw, default_cc=DEFAULT_CC):
    if not raw: return None
    digits = re.sub(r"[^\d]", "", raw.strip())
    if not digits or len(digits) < 7 or len(digits) > 15: return None
    for cc in KNOWN_CCS:
        if digits.startswith(cc):
            local = digits[len(cc):]
            if len(local) >= 6:
                return f"+{cc}{local}"
    if digits.startswith("0") and len(digits) >= 9:
        return f"+{default_cc}{digits[1:]}"
    if len(digits) >= 7:
        return f"+{default_cc}{digits}"
    return None

EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")
JUSTCALL = "@justcall.io"

def is_justcall(email): return email.strip().lower().endswith(JUSTCALL)

def extract_email(text):
    m = EMAIL_RE.search(text)
    if m:
        c = m.group(0).lower()
        if not is_justcall(c): return c
    return None

def normalise_email(raw):
    e = raw.strip().lower()
    return e if (e and EMAIL_RE.fullmatch(e)) else None

PHONE_IN_NAME_RE = re.compile(r"^\+?\s*[\d\s\-\(\)]{6,}$")
VOWELS = set("aeiouAEIOU")
PLACEHOLDER_NAMES = {"new justcall contact","justcall contact","unknown","n/a","na","none","test","noname"}

def is_phone_in_name(name): return bool(PHONE_IN_NAME_RE.match(name.strip()))
def is_email_in_name(name): return bool(EMAIL_RE.search(name))

def is_low_quality(name):
    name = name.strip()
    if len(name) < MIN_NAME_LEN: return True
    if name.lower() in PLACEHOLDER_NAMES: return True
    letters = re.sub(r"[^a-zA-Z]", "", name)
    if len(letters) > JUNK_NO_VOWEL_THRESHOLD and not any(c in VOWELS for c in letters): return True
    words = name.lower().split()
    if len(words) >= 2 and len(set(words)) < len(words): return True
    return False

def title_case(name):
    parts = []
    for w in name.strip().split():
        parts.append(w if (w.isupper() and len(w) <= 3) else w.capitalize())
    return " ".join(parts)

LOCATION_MAP = {
    "melbourne":"Melbourne","sydney":"Sydney","singapore":"Singapore",
    "adelaide":"Adelaide","brisbane":"Brisbane","perth":"Perth",
    "auckland":"Auckland","new zealand":"New Zealand","gold coast":"Gold Coast","canberra":"Canberra",
}
def normalise_location(raw):
    if not raw: return ""
    return LOCATION_MAP.get(raw.strip().lower(), raw.strip().title())

CUSTOM_SRC_RE = re.compile(r"^Custom\((.+)\)$", re.IGNORECASE)
def normalise_lead_source(raw):
    if not raw: return ""
    m = CUSTOM_SRC_RE.match(raw.strip())
    return m.group(1).strip().title() if m else raw.strip().title()

def process_row(row):
    record_id  = row.get("Record Id","").strip()
    raw_name   = row.get("Contact Name","").strip()
    raw_email  = row.get("Email","").strip()
    raw_mobile = row.get("Mobile","").strip()
    created    = row.get("Created Time","").strip()
    modified   = row.get("Modified Time","").strip()
    gender     = row.get("Gender","").strip()

    phone=None; email=None; name=None; flags=[]

    if raw_email:
        if is_justcall(raw_email):
            phone = normalise_phone(raw_email.split("@")[0])
            stats.justcall_emails_cleared += 1
            flags.append("justcall_email_cleared")
        else:
            email = normalise_email(raw_email)
            if not email: flags.append("invalid_email_cleared")

    if is_phone_in_name(raw_name):
        extracted = normalise_phone(raw_name)
        if extracted and not phone: phone = extracted
        stats.phones_extracted_from_name += 1
        flags.append("phone_extracted_from_name")
        name = None
    elif is_email_in_name(raw_name):
        extracted_email = extract_email(raw_name)
        if extracted_email and not email:
            email = extracted_email
            stats.emails_extracted_from_name += 1
            flags.append("email_extracted_from_name")
        name = None
    else:
        name = raw_name or None

    if raw_mobile:
        n = normalise_phone(raw_mobile)
        if n:
            if not phone: phone = n
            elif phone != n:
                phone = n
                flags.append("phone_conflict_mobile_preferred")
            stats.phones_normalised += 1
        else:
            stats.phones_invalid_cleared += 1
            flags.append("invalid_phone_cleared")

    if name:
        if is_low_quality(name):
            stats.names_flagged_low_quality += 1
            flags.append("low_quality_name")
        else:
            normed = title_case(name)
            if normed != name: stats.names_normalised += 1
            name = normed

    if not email and not phone:
        stats.no_identity += 1
        flags.append("no_identity")

    out = {
        "record_id":    record_id,
        "name":         name or "",
        "email":        email or "",
        "phone":        phone or "",
        "location":     normalise_location(row.get("Categories","").strip()),
        "lead_source":  normalise_lead_source(row.get("Lead Source","").strip()),
        "gender":       gender.capitalize() if gender else "",
        "created_at":   created,
        "modified_at":  modified,
        "import_flags": "|".join(flags),
    }

    if flags and len(stats.sample_issues) < 500:
        stats.sample_issues.append({"record_id":record_id,"flags":flags,
            "original_name":raw_name,"original_email":raw_email,"original_phone":raw_mobile,
            "resolved_email":email or "","resolved_phone":phone or ""})
    return out

def _parse_ts(ts):
    try: return datetime.strptime(ts, "%Y-%m-%d %H:%M:%S")
    except: return datetime.min

def deduplicate(rows):
    email_map={}; phone_map={}; kept=[]
    for row in rows:
        email=row["email"]; phone=row["phone"]
        match = email_map.get(email) if email else None
        if not match: match = phone_map.get(phone) if phone else None
        if match:
            stats.duplicates_removed += 1
            if _parse_ts(row["modified_at"]) > _parse_ts(match["modified_at"]):
                for k,v in match.items():
                    if v and not row.get(k): row[k]=v
                match.update(row)
            else:
                for k,v in row.items():
                    if v and not match.get(k): match[k]=v
            if email: email_map[email]=match
            if phone: phone_map[phone]=match
            continue
        kept.append(row)
        if email: email_map[email]=row
        if phone: phone_map[phone]=row
    return kept

def write_report(path, rows_in, rows_out):
    flag_counter = Counter()
    for issue in stats.sample_issues:
        for f in issue["flags"]: flag_counter[f] += 1

    lines = [
        "="*62,"  CRM DATA CLEANING REPORT","="*62,
        f"  Input rows:                     {rows_in:>10,}",
        f"  Output rows (after dedup):      {rows_out:>10,}",
        f"  Duplicates removed:             {stats.duplicates_removed:>10,}",
        "",
        "── Transformations ───────────────────────────────────────",
        f"  JustCall fake emails cleared:   {stats.justcall_emails_cleared:>10,}",
        f"  Phones extracted from name:     {stats.phones_extracted_from_name:>10,}",
        f"  Emails extracted from name:     {stats.emails_extracted_from_name:>10,}",
        f"  Names normalised (casing):      {stats.names_normalised:>10,}",
        f"  Names flagged low-quality:      {stats.names_flagged_low_quality:>10,}",
        f"  Phones normalised to E.164:     {stats.phones_normalised:>10,}",
        f"  Invalid phones cleared:         {stats.phones_invalid_cleared:>10,}",
        f"  Rows with no identity at all:   {stats.no_identity:>10,}",
        "","── Flag Frequency ────────────────────────────────────────",
    ]
    for flag,count in flag_counter.most_common():
        lines.append(f"  {flag:<42} {count:>8,}")
    lines += ["","── Sample Flagged Rows (first 20) ────────────────────────"]
    for issue in stats.sample_issues[:20]:
        lines += [
            f"  [{issue['record_id']}]",
            f"    flags:           {', '.join(issue['flags'])}",
            f"    original name:   {issue['original_name']}",
            f"    original email:  {issue['original_email']}",
            f"    original phone:  {issue['original_phone']}",
            f"    resolved email:  {issue['resolved_email']}",
            f"    resolved phone:  {issue['resolved_phone']}","",
        ]
    lines.append("="*62)
    with open(path,"w",encoding="utf-8") as f: f.write("\n".join(lines))
    log.info("Report written to %s", path)

def main():
    if len(sys.argv) < 3:
        print(__doc__); sys.exit(1)
    input_path  = sys.argv[1]
    output_path = sys.argv[2]
    report_path = sys.argv[3] if len(sys.argv) >= 4 else "cleaning_report.txt"

    log.info("Reading %s …", input_path)
    with open(input_path, encoding="utf-8-sig", newline="") as f:
        raw_rows = list(csv.DictReader(f))
    stats.total = len(raw_rows)
    log.info("Loaded %d rows", stats.total)

    log.info("Cleaning …")
    cleaned = []
    for i,row in enumerate(raw_rows):
        if i % 20000 == 0 and i: log.info("  … %d / %d", i, stats.total)
        cleaned.append(process_row(row))

    log.info("Deduplicating …")
    deduped = deduplicate(cleaned)
    stats.output_rows = len(deduped)
    log.info("Done — %d rows kept, %d duplicates removed", stats.output_rows, stats.duplicates_removed)

    if deduped:
        with open(output_path,"w",encoding="utf-8",newline="") as f:
            writer = csv.DictWriter(f, fieldnames=list(deduped[0].keys()))
            writer.writeheader(); writer.writerows(deduped)
        log.info("Clean CSV written → %s", output_path)

    write_report(report_path, stats.total, stats.output_rows)
    print(f"\n── Summary ──────────────────────────────────────────────")
    print(f"  Input rows:       {stats.total:>10,}")
    print(f"  Output rows:      {stats.output_rows:>10,}")
    print(f"  Duplicates cut:   {stats.duplicates_removed:>10,}")
    print(f"  No-identity rows: {stats.no_identity:>10,}  ← kept, flagged")
    print(f"  Report:           {report_path}")
    print(f"─────────────────────────────────────────────────────────\n")

if __name__ == "__main__":
    main()