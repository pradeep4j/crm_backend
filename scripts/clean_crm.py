"""
clean_crm.py  —  Zoho CRM export cleaner

Usage:
    python clean_crm.py <input.csv> <output_clean.csv> [report.txt]
"""

import sys, re, csv, logging
from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional
from collections import Counter

# Force UTF-8 stdout on Windows — prevents cp1252 crash on box-drawing chars
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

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
    if not raw: return None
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

# ---------------------------------------------------------------------------
# Location normalisation
# ---------------------------------------------------------------------------

def _clean_str(val) -> str:
    if not val: return ""
    return re.sub(r"\s+", " ", str(val).strip())

# city key (lowercase) → (canonical_city, state, country)
# Covers every variant observed in this dataset's city column.
CITY_CANON: dict = {
    # ── Melbourne & suburbs / typos ──────────────────────────────────────────
    "melbourne":                ("Melbourne", "Victoria",                      "Australia"),
    "melb":                     ("Melbourne", "Victoria",                      "Australia"),
    "mel":                      ("Melbourne", "Victoria",                      "Australia"),
    "melbone":                  ("Melbourne", "Victoria",                      "Australia"),
    "melburone":                ("Melbourne", "Victoria",                      "Australia"),
    "0_melbourne":              ("Melbourne", "Victoria",                      "Australia"),
    "melbourne city australia": ("Melbourne", "Victoria",                      "Australia"),
    "melbourne, australia":     ("Melbourne", "Victoria",                      "Australia"),
    "melbourne victoria":       ("Melbourne", "Victoria",                      "Australia"),
    "melbourne/ vic":           ("Melbourne", "Victoria",                      "Australia"),
    "currently in melbourne":   ("Melbourne", "Victoria",                      "Australia"),
    "melbourne airport":        ("Melbourne", "Victoria",                      "Australia"),
    "port melbourne":           ("Melbourne", "Victoria",                      "Australia"),
    "south melbourne":          ("Melbourne", "Victoria",                      "Australia"),
    "east melbourne":           ("Melbourne", "Victoria",                      "Australia"),
    "north melbourne":          ("Melbourne", "Victoria",                      "Australia"),
    "west melbourne":           ("Melbourne", "Victoria",                      "Australia"),
    "wollert, melbourne":       ("Melbourne", "Victoria",                      "Australia"),
    "preston, melbourne":       ("Melbourne", "Victoria",                      "Australia"),
    # ── Sydney & suburbs / typos ─────────────────────────────────────────────
    "sydney":                   ("Sydney",    "New South Wales",               "Australia"),
    "sydeny":                   ("Sydney",    "New South Wales",               "Australia"),
    "0_sydney":                 ("Sydney",    "New South Wales",               "Australia"),
    "sydney australia":         ("Sydney",    "New South Wales",               "Australia"),
    "sydney, australia":        ("Sydney",    "New South Wales",               "Australia"),
    "sydney bankstown":         ("Sydney",    "New South Wales",               "Australia"),
    "bankstown sydney":         ("Sydney",    "New South Wales",               "Australia"),
    "sydney pagewood":          ("Sydney",    "New South Wales",               "Australia"),
    "sydney nsw":               ("Sydney",    "New South Wales",               "Australia"),
    # ── Singapore variants ───────────────────────────────────────────────────
    "singapore":                ("Singapore", "",                              "Singapore"),
    "singapore city":           ("Singapore", "",                              "Singapore"),
    "central singapore":        ("Singapore", "",                              "Singapore"),
    # ── Other AU cities ──────────────────────────────────────────────────────
    "adelaide":                 ("Adelaide",   "South Australia",              "Australia"),
    "brisbane":                 ("Brisbane",   "Queensland",                   "Australia"),
    "perth":                    ("Perth",      "Western Australia",            "Australia"),
    "gold coast":               ("Gold Coast", "Queensland",                   "Australia"),
    "canberra":                 ("Canberra",   "Australian Capital Territory", "Australia"),
    "darwin":                   ("Darwin",     "Northern Territory",           "Australia"),
    "hobart":                   ("Hobart",     "Tasmania",                     "Australia"),
    "geelong":                  ("Geelong",    "Victoria",                     "Australia"),
    "newcastle":                ("Newcastle",  "New South Wales",              "Australia"),
    "wollongong":               ("Wollongong", "New South Wales",              "Australia"),
    # ── New Zealand ──────────────────────────────────────────────────────────
    "auckland":                 ("Auckland",   "Auckland",                     "New Zealand"),
    "wellington":               ("Wellington", "",                             "New Zealand"),
    "christchurch":             ("Christchurch", "",                          "New Zealand"),
}

# state column value (lowercase) → (canonical_state, country)
# Covers every variant observed in this dataset's state column.
STATE_CANON: dict = {
    # ── Australian states/territories ────────────────────────────────────────
    "vic":                          ("Victoria",                      "Australia"),
    "victoria":                     ("Victoria",                      "Australia"),
    "nsw":                          ("New South Wales",               "Australia"),
    "new south wales":              ("New South Wales",               "Australia"),
    "new south wales, australia":   ("New South Wales",               "Australia"),
    "qld":                          ("Queensland",                    "Australia"),
    "queensland":                   ("Queensland",                    "Australia"),
    "sa":                           ("South Australia",               "Australia"),
    "south australia":              ("South Australia",               "Australia"),
    "wa":                           ("Western Australia",             "Australia"),
    "western australia":            ("Western Australia",             "Australia"),
    "tas":                          ("Tasmania",                      "Australia"),
    "tasmania":                     ("Tasmania",                      "Australia"),
    "act":                          ("Australian Capital Territory",  "Australia"),
    "australian capital territory": ("Australian Capital Territory",  "Australia"),
    "nt":                           ("Northern Territory",            "Australia"),
    "northern territory":           ("Northern Territory",            "Australia"),
    "australia":                    ("",                              "Australia"),
    # ── New Zealand ──────────────────────────────────────────────────────────
    "auckland":                     ("Auckland",                      "New Zealand"),
    "new zealand":                  ("",                              "New Zealand"),
    "tauranga":                     ("Bay Of Plenty",                 "New Zealand"),
    # ── Singapore regions ────────────────────────────────────────────────────
    "sg":                           ("",                              "Singapore"),
    "singapore":                    ("",                              "Singapore"),
    "central":                      ("Central",                      "Singapore"),
    "central singapore":            ("Central",                      "Singapore"),
    "north east":                   ("North East",                   "Singapore"),
    "north west":                   ("North West",                   "Singapore"),
    "south east":                   ("South East",                   "Singapore"),
    "south west":                   ("South West",                   "Singapore"),
}

# State-column values that are actually city names misplaced there
STATE_IS_CITY: dict = {
    "sydney":           ("Sydney",    "New South Wales", "Australia"),
    "sydney, australia":("Sydney",    "New South Wales", "Australia"),
    "sydney nsw":       ("Sydney",    "New South Wales", "Australia"),
    "melbourne":        ("Melbourne", "Victoria",        "Australia"),
    "hyderabad":        ("Hyderabad", "Telangana",       "India"),
    "mumbai":           ("Mumbai",    "Maharashtra",     "India"),
    "delhi":            ("Delhi",     "Delhi",           "India"),
}

# Completely discard these state values — junk, non-place, or too ambiguous
STATE_JUNK = {
    "0", "1", "m", "na", "n/a", "none", "please choose...", "video",
    "new", "col", "ex", "nd", "on", "nc", "tx", "fl", "ga", "ma",
    "pa", "va", "ca", "nj", "uk", "il", "oh",
}


def normalise_location(raw):
    """Legacy helper kept for backward compat."""
    if not raw: return ""
    key = _clean_str(raw).lower()
    canon = CITY_CANON.get(key)
    return canon[0] if canon else _clean_str(raw).title()


def extract_location(row):
    raw_city    = _clean_str(row.get("Mailing City")     or row.get("Other City"))
    raw_state   = _clean_str(row.get("Mailing State")    or row.get("Other State"))
    raw_country = _clean_str(row.get("Mailing Country")  or row.get("Other Country"))

    city    = ""
    state   = ""
    country = raw_country.strip().title() if raw_country else ""

    # ── resolve city ─────────────────────────────────────────────────────────
    if raw_city:
        city_key = raw_city.lower()

        # Compound values like "Suburb, City" or "City, State, Country":
        # try the full string first, then walk parts right-to-left for a known city
        if "," in raw_city and city_key not in CITY_CANON:
            parts = [p.strip() for p in raw_city.split(",")]
            matched = next((p for p in reversed(parts) if p.lower() in CITY_CANON), None)
            raw_city = matched if matched else parts[0]
            city_key = raw_city.lower()

        # Strip trailing state/country suffixes e.g. "Blacktown Nsw" → "Blacktown"
        for suffix in (" nsw", " vic", " qld", " sa", " wa", " act",
                       " australia", " new south wales"):
            if city_key.endswith(suffix) and city_key not in CITY_CANON:
                raw_city = raw_city[:len(raw_city) - len(suffix)].strip()
                city_key = raw_city.lower()
                break

        canon = CITY_CANON.get(city_key)
        if canon:
            city, s, c = canon
            state   = state   or s
            country = country or c
        else:
            city = raw_city.title()

    # ── resolve state ─────────────────────────────────────────────────────────
    if raw_state:
        state_key = raw_state.lower()

        # Discard numeric / junk / URL garbage
        if (state_key in STATE_JUNK
                or re.fullmatch(r"[\d/\-]+", state_key)
                or state_key.startswith("http")):
            pass

        # State column holds a city name (common data entry mistake)
        elif state_key in STATE_IS_CITY:
            if not city:
                city, s, c = STATE_IS_CITY[state_key]
                state   = state   or s
                country = country or c

        # Known state / territory
        elif state_key in STATE_CANON:
            s, c = STATE_CANON[state_key]
            state   = state   or s
            country = country or c

        # Compound like "Balmain, New South Wales, Australia" — extract state
        elif "," in raw_state:
            for part in raw_state.split(","):
                pk = part.strip().lower()
                if pk in STATE_CANON:
                    s, c = STATE_CANON[pk]
                    state   = state   or s
                    country = country or c
                    break

        # Keep raw value if we have nothing better
        else:
            state = state or raw_state.strip().title()

    return {
        "city":    city.strip(),
        "state":   state.strip(),
        "country": country.strip(),
    }

CUSTOM_SRC_RE = re.compile(r"^Custom\((.+)\)$", re.IGNORECASE)

STATUS_MAP = {
    "new": "zoho_import",
    "contacted": "contacted",
    "interested": "interested",
    "not interested": "not_interested",
}

SOURCE_MAP = {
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
}

def normalise_status(raw):
    if not raw: return "zoho_import"
    return STATUS_MAP.get(raw.strip().lower(), "imported")

def normalise_lead_source(raw):
    if not raw:
        return ""

    raw_clean = raw.strip().lower()

    # Handle Custom(xxx)
    m = CUSTOM_SRC_RE.match(raw.strip())
    if m:
        inner = m.group(1).strip().lower()
        raw_clean = f"custom({inner})"

    return SOURCE_MAP.get(raw_clean, raw_clean.replace(" ", "_"))

def parse_date(val):
    if not val: return None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y"):
        try:
            return datetime.strptime(val.strip(), fmt)
        except:
            continue
    return None

def parse_bool(val):
    return str(val).strip().lower() in ["yes", "true", "1", "opt in", "opt-in"]

# ---------------------------------------------------------------------------
# Categories → locations helpers
# ---------------------------------------------------------------------------

# Maps category token (lowercase) → location dict.
# Covers every value observed in the Categories column.
CATEGORY_LOCATION_MAP = {
    "adelaide":         {"city": "Adelaide",   "state": "South Australia",  "country": "Australia"},
    "brisbane":         {"city": "Brisbane",   "state": "Queensland",       "country": "Australia"},
    "melbourne":        {"city": "Melbourne",  "state": "Victoria",         "country": "Australia"},
    "melton":           {"city": "Melton",     "state": "Victoria",         "country": "Australia"},
    "melton south":     {"city": "Melton",     "state": "Victoria",         "country": "Australia"},
    "sydney":           {"city": "Sydney",     "state": "New South Wales",  "country": "Australia"},
    "perth":            {"city": "Perth",      "state": "Western Australia","country": "Australia"},
    "canberra":         {"city": "Canberra",   "state": "Australian Capital Territory", "country": "Australia"},
    "darwin":           {"city": "Darwin",     "state": "Northern Territory","country": "Australia"},
    "auckland":         {"city": "Auckland",   "state": "Auckland",         "country": "New Zealand"},
    "singapore":        {"city": "Singapore",  "state": "",                 "country": "Singapore"},
    "new south wales":  {"city": "",           "state": "New South Wales",  "country": "Australia"},
    "nsw":              {"city": "",           "state": "New South Wales",  "country": "Australia"},
    "queensland":       {"city": "",           "state": "Queensland",       "country": "Australia"},
    "pyrmont":          {"city": "Pyrmont",    "state": "New South Wales",  "country": "Australia"},
    "bc sydney":        {"city": "Sydney",     "state": "New South Wales",  "country": "Australia"},
}

# Tokens in Categories that are NOT locations — skip silently
CATEGORY_NON_LOCATION = {
    "promoter", "bc newsletter", "bc sydney", "bc", "blanks", "",
}


def _parse_category_locations(raw: str) -> list:
    """
    Parse a Categories field like "ADELAIDE, MELBOURNE, SYDNEY" or
    "BC Newsletter, BC SYDNEY" into an ordered list of location dicts.
    The first recognised location becomes the primary.
    Non-location tokens are discarded silently.
    """
    if not raw:
        return []
    results = []
    for token in raw.split(","):
        token = token.strip().lower()
        if token in CATEGORY_NON_LOCATION:
            continue
        loc = CATEGORY_LOCATION_MAP.get(token)
        if loc:
            results.append(dict(loc))  # copy so we can backfill without mutating map
        # Unknown tokens are silently skipped (city names, junk, etc.)
    return results


def serialise_locations(locs: list) -> str:
    """
    Serialise a list of location dicts to a pipe/semicolon string for CSV storage.
    Format:  city:Sydney|state:New South Wales|country:Australia;city:Melbourne|...
    Empty fields are omitted. Returns "" for an empty/all-blank list.
    """
    parts = []
    for loc in locs:
        fields = "|".join(
            f"{k}:{v}" for k, v in loc.items() if v
        )
        if fields:
            parts.append(fields)
    return ";".join(parts)


def deserialise_locations(s: str) -> list:
    """
    Inverse of serialise_locations — used by the JS mapper side (documented here
    for reference; actual parsing happens in JS).
    """
    if not s:
        return []
    result = []
    for entry in s.split(";"):
        loc = {}
        for pair in entry.split("|"):
            if ":" in pair:
                k, v = pair.split(":", 1)
                loc[k] = v
        if loc:
            result.append(loc)
    return result


def _normalise_leads_row(row: dict) -> dict:
    """
    Re-key a Zoho Leads export row so that process_row() can treat it
    identically to a Contacts row.  Only the fields that differ are mapped;
    everything else is passed through unchanged.
    """
    mapped = dict(row)
    # Name field
    if "Lead Name" in row and "Contact Name" not in row:
        mapped["Contact Name"] = row.get("Lead Name", "")
    # Address fields (Leads has bare City/State/Country; Contacts has Mailing prefix)
    for plain, mailing in (("City", "Mailing City"), ("State", "Mailing State"), ("Country", "Mailing Country")):
        if plain in row and mailing not in row:
            mapped[mailing] = row.get(plain, "")
    # Date of Birth capitalisation variant
    if "Date Of Birth" in row and "Date of Birth" not in row:
        mapped["Date of Birth"] = row.get("Date Of Birth", "")
    # Modified Time column name variant
    if "Last Update" in row and "Modified Time" not in row:
        mapped["Modified Time"] = row.get("Last Update", "")
    # Email OPT is absent in Leads — leave it blank so process_row falls back to Email Opt Out
    mapped.setdefault("Email OPT", "")
    return mapped


def _is_leads_file(rows: list) -> bool:
    """Return True if the row dicts look like a Leads export."""
    if not rows:
        return False
    return "Lead Name" in rows[0] or "Is Converted" in rows[0]


def process_row(row):
    record_id  = row.get("Record Id","").strip()
    raw_name   = row.get("Contact Name","").strip()
    raw_email  = row.get("Email","").strip()
    raw_mobile = row.get("Mobile","").strip()
    created    = row.get("Created Time","").strip()
    modified   = row.get("Modified Time","").strip()
    gender     = row.get("Gender","").strip()
    first      = row.get("First Name","").strip()
    last       = row.get("Last Name","").strip()
    secondary_email = normalise_email(row.get("Secondary Email","").strip())

    raw_email_opt_out = row.get("Email Opt Out","").strip()
    raw_email_opt_in  = row.get("Email OPT","").strip()
    if raw_email_opt_in:
        email_opt = parse_bool(raw_email_opt_in)
    else:
        email_opt = not parse_bool(raw_email_opt_out)

    sms_opt = parse_bool(row.get("SMS OPT","").strip())
    tags = [t.strip() for t in row.get("Tag","").split(",") if t.strip()]

    # Parse Categories column into an ordered list of location objects.
    # e.g. "ADELAIDE, MELBOURNE, SYDNEY" or "BC Newsletter, BC SYDNEY"
    # Non-location tokens are silently skipped.
    categories_raw = row.get("Categories","").strip()
    category_locations = _parse_category_locations(categories_raw)

    status = normalise_status(
        row.get("Lead Status","").strip() or row.get("Status","").strip()
    )
    dob = parse_date(row.get("Date of Birth","").strip())

    GENDER_MAP = {
        "m": "male",
        "male": "male",
        "f": "female",
        "female": "female"
    }
    gender = GENDER_MAP.get(gender.lower(), "")

    phone = None
    email = None
    name  = None
    flags = []

    # Build name from first+last if available (before raw_name fallback below)
    if first or last:
        name = f"{first} {last}".strip()

    # Resolve email
    if raw_email:
        if is_justcall(raw_email):
            extracted_phone = normalise_phone(raw_email.split("@")[0])
            if extracted_phone and not phone:
                phone = extracted_phone
            stats.justcall_emails_cleared += 1
            flags.append("justcall_email_cleared")
        else:
            email = normalise_email(raw_email)
            if not email:
                flags.append("invalid_email_cleared")

    if not email and secondary_email:
        email = secondary_email
        flags.append("secondary_email_used")

    # Extract phone/email embedded in Contact Name
    if raw_name:
        if is_phone_in_name(raw_name):
            extracted = normalise_phone(raw_name)
            if extracted and not phone:
                phone = extracted
            stats.phones_extracted_from_name += 1
            flags.append("phone_extracted_from_name")
            name = None  # discard name — it was actually a phone number
        elif is_email_in_name(raw_name):
            extracted_email = extract_email(raw_name)
            if extracted_email and not email:
                email = extracted_email
                stats.emails_extracted_from_name += 1
                flags.append("email_extracted_from_name")
            name = None  # discard name — it was actually an email
        else:
            # Only fall back to raw Contact Name if first+last didn't give us a name
            if not name:
                name = raw_name or None

    # Resolve phone from Mobile / Phone / Home Phone fields
    # (Mobile wins if it normalises; Phone and Home Phone are fallbacks)
    for phone_field in ["Mobile", "Phone", "Home Phone"]:
        raw = row.get(phone_field, "").strip()
        if not raw:
            continue
        n = normalise_phone(raw)
        if n:
            if not phone:
                phone = n
            elif phone != n and phone_field == "Mobile":
                phone = n
                flags.append("phone_conflict_mobile_preferred")
            stats.phones_normalised += 1
            break
        else:
            if phone_field == "Mobile" and raw:
                stats.phones_invalid_cleared += 1
                flags.append("invalid_phone_cleared")

    # Normalise / quality-check name
    if name:
        if is_low_quality(name):
            stats.names_flagged_low_quality += 1
            flags.append("low_quality_name")
        else:
            normed = title_case(name)
            if normed != name:
                stats.names_normalised += 1
            name = normed

    if not email and not phone:
        stats.no_identity += 1
        flags.append("no_identity")

    # Build primary location: category_locations[0] takes priority,
    # falling back to mailing address fields.
    mailing_loc = extract_location(row)
    if category_locations:
        primary_loc = category_locations[0]
        # Backfill mailing address state/country if category only gave city
        if not primary_loc["state"] and mailing_loc["state"]:
            primary_loc["state"] = mailing_loc["state"]
        if not primary_loc["country"] and mailing_loc["country"]:
            primary_loc["country"] = mailing_loc["country"]
        extra_locs = category_locations[1:]
    else:
        primary_loc = mailing_loc
        extra_locs = []

    # Serialise locations for CSV.
    # Format per entry: "city:Sydney|state:New South Wales|country:Australia"
    # Multiple entries separated by ";"
    all_locs = [primary_loc] + extra_locs
    locations_str = serialise_locations(all_locs)

    out = {
        "record_id":       record_id,
        "name":            name or "",
        "email":           email or "",
        "phone":           phone or "",
        "secondary_email": secondary_email or "",
        "tags":            "|".join(tags),
        "locations":       locations_str,
        "lead_source":     normalise_lead_source(row.get("Lead Source","").strip()),
        "status":          status,
        "gender":          gender,
        "dob":             dob.strftime("%Y-%m-%d") if dob else "",
        "created_at":      created,
        "modified_at":     modified,
        "email_opt_in":    email_opt,
        "sms_opt_in":      sms_opt,
        "import_flags":    "|".join(flags),
    }

    if flags and len(stats.sample_issues) < 500:
        stats.sample_issues.append({
            "record_id":      record_id,
            "flags":          flags,
            "original_name":  raw_name,
            "original_email": raw_email,
            "original_phone": raw_mobile,
            "resolved_email": email or "",
            "resolved_phone": phone or "",
        })
    return out

def _parse_ts(ts):
    for fmt in ("%Y-%m-%d %H:%M:%S", "%d/%m/%Y %H:%M:%S", "%m/%d/%Y %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(ts.strip(), fmt)
        except:
            continue
    return datetime.min

def deduplicate(rows):
    email_map = {}
    phone_map = {}
    kept = []
    # Build a canonical dict so in-place updates propagate
    canon = {}   # id(row) → the kept dict

    for row in rows:
        email = row["email"]
        phone = row["phone"]

        match = email_map.get(email) if email else None
        if not match:
            match = phone_map.get(phone) if phone else None

        if match:
            stats.duplicates_removed += 1
            # Keep whichever was modified more recently; backfill empty fields from the other
            if _parse_ts(row["modified_at"]) > _parse_ts(match["modified_at"]):
                for k, v in match.items():
                    if v and not row.get(k):
                        row[k] = v
                match.update(row)
            else:
                for k, v in row.items():
                    if v and not match.get(k):
                        match[k] = v
            # Re-index under any new email/phone that appeared in the duplicate
            if email: email_map[email] = match
            if phone: phone_map[phone] = match
            continue

        kept.append(row)
        if email: email_map[email] = row
        if phone: phone_map[phone] = row

    return kept

def write_report(path, rows_in, rows_out):
    flag_counter = Counter()
    for issue in stats.sample_issues:
        for f in issue["flags"]:
            flag_counter[f] += 1

    lines = [
        "="*62, "  CRM DATA CLEANING REPORT", "="*62,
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
        "", "── Flag Frequency ────────────────────────────────────────",
    ]
    for flag, count in flag_counter.most_common():
        lines.append(f"  {flag:<42} {count:>8,}")
    lines += ["", "── Sample Flagged Rows (first 20) ────────────────────────"]
    for issue in stats.sample_issues[:20]:
        lines += [
            f"  [{issue['record_id']}]",
            f"    flags:           {', '.join(issue['flags'])}",
            f"    original name:   {issue['original_name']}",
            f"    original email:  {issue['original_email']}",
            f"    original phone:  {issue['original_phone']}",
            f"    resolved email:  {issue['resolved_email']}",
            f"    resolved phone:  {issue['resolved_phone']}", "",
        ]
    lines.append("="*62)
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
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

    is_leads = _is_leads_file(raw_rows)
    if is_leads:
        log.info("Detected Leads export — normalising schema …")
        raw_rows = [_normalise_leads_row(r) for r in raw_rows]

    log.info("Cleaning …")
    cleaned = []
    for i, row in enumerate(raw_rows):
        if i % 20000 == 0 and i:
            log.info("  … %d / %d", i, stats.total)
        cleaned.append(process_row(row))

    log.info("Deduplicating …")
    deduped = deduplicate(cleaned)
    stats.output_rows = len(deduped)
    log.info("Done — %d rows kept, %d duplicates removed", stats.output_rows, stats.duplicates_removed)

    if deduped:
        with open(output_path, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=list(deduped[0].keys()))
            writer.writeheader()
            writer.writerows(deduped)
        log.info("Clean CSV written → %s", output_path)

    write_report(report_path, stats.total, stats.output_rows)
    print(f"\n-- Summary -----------------------------------------------")
    print(f"  Input rows:       {stats.total:>10,}")
    print(f"  Output rows:      {stats.output_rows:>10,}")
    print(f"  Duplicates cut:   {stats.duplicates_removed:>10,}")
    print(f"  No-identity rows: {stats.no_identity:>10,}  (kept, flagged)")
    print(f"  Report:           {report_path}")
    print(f"----------------------------------------------------------\n")

if __name__ == "__main__":
    main()