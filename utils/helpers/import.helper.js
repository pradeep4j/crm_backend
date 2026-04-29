const parseBool = (value) => {
  if (value === undefined || value === null || value === "") return undefined;
  return ['true', '1', 'yes'].includes(String(value).toLowerCase());
};

// Bare digits from this CSV, never has the leading +
const normalisePhone = (raw) => {
  const digits = raw?.trim();
  if (!digits) return undefined;
  return digits.startsWith("+") ? digits : `+${digits}`;
};

// M/D/YYYY HH:mm  →  ISO Date (or undefined if unparseable)
const parseDate = (raw) => {
  if (!raw?.trim()) return undefined;
  const d = new Date(raw.trim());
  return isNaN(d.getTime()) ? undefined : d.toISOString();
};

const mergeLocationArrays = (existing = [], incoming = []) => {
  const keyOf = (l) =>
    `${(l.city || '').toLowerCase()}|${(l.state || '').toLowerCase()}|${(l.country || '').toLowerCase()}`;
 
  const seen = new Map();
 
  // Existing entries first — they win if the same key comes in again
  for (const loc of existing) {
    if (!loc) continue;
    const k = keyOf(loc);
    if (k === '||') continue;          // skip empty/garbage entries
    if (!seen.has(k)) seen.set(k, { ...loc });
  }
 
  // Incoming entries fill gaps only
  for (const loc of incoming) {
    if (!loc) continue;
    const k = keyOf(loc);
    if (k === '||') continue;
    if (!seen.has(k)) seen.set(k, { ...loc });
  }
 
  const merged = [...seen.values()];
  if (!merged.length) return [];
 
  // Guarantee exactly one isPrimary — first entry wins
  return merged.map((loc, i) => ({ ...loc, isPrimary: i === 0 }));
};

// export const mapCsvRowToFan = (row) => {

//   return {
//     email: row.email?.trim(),
//     displayName: row.displayName,
//     phone: row.phone,
//     dob: row.dob && !isNaN(Date.parse(row.dob))
//       ? new Date(row.dob)
//       : undefined,
//     gender: row.gender,

//     location: {
//       city: row.city,
//       state: row.state,
//       country: row.country
//     },

//     tags: row.tags
//       ? row.tags.split(',').map(t => t.trim())
//       : [],

//     consent: {
//       emailOptIn: parseBool(row.emailOptIn),
//       smsOptIn: parseBool(row.smsOptIn)
//     },

//     customFields: {
//       favGenre: row.favGenre
//     }
//   };
// };

export const mapCsvRowToFan = (row) => {
  const loc = [row.city, row.state, row.country].some(Boolean)
    ? [{
        city:      row.city    || undefined,
        state:     row.state   || undefined,
        country:   row.country || undefined,
        isPrimary: true,
      }]
    : [];
 
  return {
    email:       row.email?.trim(),
    displayName: row.displayName,
    phone:       row.phone,
    dob:         row.dob && !isNaN(Date.parse(row.dob)) ? new Date(row.dob) : undefined,
    gender:      row.gender,
    location:    loc,
    tags:        row.tags ? row.tags.split(',').map((t) => t.trim()) : [],
    consent: {
      emailOptIn: parseBool(row.emailOptIn),
      smsOptIn:   parseBool(row.smsOptIn),
    },
    customFields: {
      favGenre: row.favGenre,
    },
  };
};

// export const mapEventbriteRowToFan = (row, importTag) => {

//   if (row["Order ID"] === "TOTALS") return null;

//   const first = row["Attendee first name"]?.trim();
//   const last = row["Attendee last name"]?.trim();

//   const displayName = [first, last].filter(Boolean).join(" ");

//   const email = row["Attendee email"]?.trim();
//   const phone = row["Phone number"]?.trim();

//   const tags = [
//     importTag,
//     row["Event name"],
//     row["Ticket tier"]
//   ].filter(Boolean);

//   return {
//     email,
//     displayName,
//     phone,

//     location: {
//       city: row["Purchaser city"],
//       state: row["Purchaser state"],
//       country: row["Purchaser country"]
//     },

//     tags,

//     consent: {
//       emailOptIn: true,
//       smsOptIn: false
//     },

//     customFields: {
//       eventName: row["Event name"],
//       eventId: row["Event ID"],
//       orderId: row["Order ID"],
//       ticketTier: row["Ticket tier"],
//       ticketType: row["Ticket type"],
//       eventDate: row["Event start date"]
//     }
//   };
// };

export const mapEventbriteRowToFan = (row, importTag) => {
  if (row['Order ID'] === 'TOTALS') return null;
 
  const first       = row['Attendee first name']?.trim();
  const last        = row['Attendee last name']?.trim();
  const displayName = [first, last].filter(Boolean).join(' ');
 
  const loc = [row['Purchaser city'], row['Purchaser state'], row['Purchaser country']].some(Boolean)
    ? [{
        city:      row['Purchaser city']    || undefined,
        state:     row['Purchaser state']   || undefined,
        country:   row['Purchaser country'] || undefined,
        isPrimary: true,
      }]
    : [];
 
  return {
    email:       row['Attendee email']?.trim(),
    displayName,
    phone:       row['Phone number']?.trim(),
    location:    loc,
    tags: [importTag, row['Event name'], row['Ticket tier']].filter(Boolean),
    consent: { emailOptIn: true, smsOptIn: false },
    customFields: {
      eventName:  row['Event name'],
      eventId:    row['Event ID'],
      orderId:    row['Order ID'],
      ticketTier: row['Ticket tier'],
      ticketType: row['Ticket type'],
      eventDate:  row['Event start date'],
    },
  };
};

function parseLocations(raw) {
  if (!raw?.trim()) return [];
  return raw
    .split(";")
    .map((entry, index) => {
      const loc = {};
      for (const pair of entry.split("|")) {
        const colon = pair.indexOf(":");
        if (colon !== -1) {
          const k = pair.slice(0, colon).trim();
          const v = pair.slice(colon + 1).trim();
          if (k && v) loc[k] = v;
        }
      }
      if (!Object.keys(loc).length) return null;
      return {
        city:      loc.city      || undefined,
        state:     loc.state     || undefined,
        country:   loc.country   || undefined,
        isPrimary: index === 0,
      };
    })
    .filter(Boolean);
}
 
export const mapZohoRowToFan = (row, importTag) => {
  const email          = row["email"]?.trim().toLowerCase()           || undefined;
  const secondaryEmail = row["secondary_email"]?.trim().toLowerCase() || undefined;
  const phone          = normalisePhone(row["phone"]);
 
  if (!email && !phone) return null;
 
  const location = parseLocations(row["locations"]);
 
  return {
    email,
    phone,
    emails: [email, secondaryEmail].filter(Boolean),
    phones: phone ? [phone] : [],
 
    displayName: row["name"]?.trim() || undefined,
    gender:      row["gender"]?.trim().toLowerCase() || undefined,
    dob:         parseDate(row["dob"]),
 
    // Array matching schema: location: [{ city, state, country, isPrimary }]
    // First entry has isPrimary: true.
    location,
 
    source: row["lead_source"]?.toLowerCase() || "import",
    status: row["status"]?.trim() || "zoho_import",
 
    consent: {
      emailOptIn: parseBool(row["email_opt_in"]),
      smsOptIn:   parseBool(row["sms_opt_in"]),
    },
 
    tags: [
      ...(row["tags"] ? row["tags"].split("|").map((t) => t.trim()).filter(Boolean) : []),
      ...(importTag ? [importTag] : []),
    ],
 
    customFields: {
      zohoRecordId:    row["record_id"]    || undefined,
      zohoLeadSource:  row["lead_source"]  || undefined,
      zohoImportFlags: row["import_flags"] || undefined,
      zohoCreatedAt:   parseDate(row["created_at"]),
      zohoModifiedAt:  parseDate(row["modified_at"]),
    },
  };
};

// export const updateOp = (contact, fan) => {
//   const update = {
//     $set: {},
//     $addToSet: {}
//   };

//   // =========================
//   // SAFE FIELD SET
//   // =========================

//   if (!contact.displayName && fan.displayName) {
//     update.$set.displayName = fan.displayName;
//   }

//   if (fan.location) {
//     update.$set.location = {
//       ...contact.location,
//       ...fan.location
//     };
//   }

//   if (fan.gender && !contact.gender) {
//     update.$set.gender = fan.gender;
//   }

//   if (fan.dob && !contact.dob) {
//     update.$set.dob = fan.dob;
//   }

//   if (fan.consent) {
//     const mergedConsent = { ...(contact.consent || {}) };

//     if (fan.consent?.emailOptIn !== undefined && fan.consent?.emailOptIn !== null) {
//       mergedConsent.emailOptIn = fan.consent.emailOptIn;
//     }

//     if (fan.consent?.smsOptIn !== undefined && fan.consent?.smsOptIn !== null) {
//       mergedConsent.smsOptIn = fan.consent.smsOptIn;
//     }

//     if (fan.consent?.consentedAt) {
//       mergedConsent.consentedAt = fan.consent.consentedAt;
//     }

//     if (Object.keys(mergedConsent).length) {
//       update.$set.consent = mergedConsent;
//     }
//   }

//   // =========================
//   // PRIMARY EMAIL / PHONE
//   // =========================

//   if (fan.email && !contact.email) {
//     update.$set.email = fan.email;
//   }

//   if (fan.phone && !contact.phone) {
//     update.$set.phone = fan.phone;
//   }

//   // =========================
//   // ARRAY MERGES
//   // =========================

//   if (fan.emails?.length) {
//     update.$addToSet.emails = { $each: fan.emails };
//   }

//   if (fan.phones?.length) {
//     update.$addToSet.phones = { $each: fan.phones };
//   }

//   if (fan.tags?.length) {
//     update.$addToSet.tags = { $each: fan.tags };
//   }

//   // =========================
//   // CUSTOM FIELDS (⚠️ merge carefully)
//   // =========================

//   if (fan.customFields) {
//     update.$set.customFields = {
//       ...(contact.customFields || {}),
//       ...fan.customFields
//     };
//   }

//   // =========================
//   // METADATA
//   // =========================

//   update.$set.lastSyncedAt = new Date();

//   return {
//     updateOne: {
//       filter: { _id: contact._id },
//       update
//     }
//   };
// };

// export const mergeOp = (primary, secondary, fan) => {
//   const mergedEmails = [
//     ...(primary.emails || []),
//     ...(secondary.emails || []),
//     ...(fan.emails || [])
//   ];

//   const mergedPhones = [
//     ...(primary.phones || []),
//     ...(secondary.phones || []),
//     ...(fan.phones || [])
//   ];

//   const mergedTags = [
//     ...(primary.tags || []),
//     ...(secondary.tags || []),
//     ...(fan.tags || [])
//   ];

//   const mergedConsent = {
//     emailOptIn:
//       primary.consent?.emailOptIn ||
//       secondary.consent?.emailOptIn ||
//       fan.consent?.emailOptIn,

//     smsOptIn:
//       primary.consent?.smsOptIn ||
//       secondary.consent?.smsOptIn ||
//       fan.consent?.smsOptIn,

//     consentedAt:
//       fan.consent?.consentedAt ||
//       primary.consent?.consentedAt ||
//       secondary.consent?.consentedAt
//   };

//   return {
//     updateOne: {
//       filter: { _id: primary._id },
//       update: {
//         $set: {
//           // preserve primary identity
//           email: primary.email || secondary.email || fan.email,
//           phone: primary.phone || secondary.phone || fan.phone,

//           displayName:
//             primary.displayName ||
//             secondary.displayName ||
//             fan.displayName,

//           location: {
//             ...secondary.location,
//             ...primary.location,
//             ...fan.location
//           },

//           consent: mergedConsent,

//           customFields: {
//             ...(secondary.customFields || {}),
//             ...(primary.customFields || {}),
//             ...(fan.customFields || {})
//           },

//           lastSyncedAt: new Date()
//         },

//         $addToSet: {
//           emails: { $each: mergedEmails },
//           phones: { $each: mergedPhones },
//           tags: { $each: mergedTags }
//         }
//       }
//     }
//   };
// };


export const updateOp = (contact, fan) => {
  const update = {
    $set:      {},
    $addToSet: {},
  };
 
  if (!contact.displayName && fan.displayName) {
    update.$set.displayName = fan.displayName;
  }
 
  // 🔧 FIX: location is an ARRAY, merge as array — never spread into object
  if (Array.isArray(fan.location) && fan.location.length > 0) {
    update.$set.location = mergeLocationArrays(contact.location, fan.location);
  }
 
  if (fan.gender && !contact.gender) {
    update.$set.gender = fan.gender;
  }
 
  if (fan.dob && !contact.dob) {
    update.$set.dob = fan.dob;
  }
 
  if (fan.consent) {
    const mergedConsent = { ...(contact.consent || {}) };
 
    if (fan.consent?.emailOptIn !== undefined && fan.consent?.emailOptIn !== null) {
      mergedConsent.emailOptIn = fan.consent.emailOptIn;
    }
    if (fan.consent?.smsOptIn !== undefined && fan.consent?.smsOptIn !== null) {
      mergedConsent.smsOptIn = fan.consent.smsOptIn;
    }
    if (fan.consent?.consentedAt) {
      mergedConsent.consentedAt = fan.consent.consentedAt;
    }
 
    if (Object.keys(mergedConsent).length) {
      update.$set.consent = mergedConsent;
    }
  }
 
  if (fan.email && !contact.email) update.$set.email = fan.email;
  if (fan.phone && !contact.phone) update.$set.phone = fan.phone;
 
  if (fan.emails?.length) update.$addToSet.emails = { $each: fan.emails };
  if (fan.phones?.length) update.$addToSet.phones = { $each: fan.phones };
  if (fan.tags?.length)   update.$addToSet.tags   = { $each: fan.tags };
 
  if (fan.customFields) {
    update.$set.customFields = {
      ...(contact.customFields || {}),
      ...fan.customFields,
    };
  }
 
  update.$set.lastSyncedAt = new Date();
 
  // Clean empty operators — Mongo complains if $set or $addToSet is {}
  if (!Object.keys(update.$set).length)      delete update.$set;
  if (!Object.keys(update.$addToSet).length) delete update.$addToSet;
 
  return {
    updateOne: {
      filter: { _id: contact._id },
      update,
    },
  };
};
 
 
// ── Patched mergeOp ─────────────────────────────────────────────────────────
export const mergeOp = (primary, secondary, fan) => {
  const mergedEmails = [...(primary.emails || []), ...(secondary.emails || []), ...(fan.emails || [])];
  const mergedPhones = [...(primary.phones || []), ...(secondary.phones || []), ...(fan.phones || [])];
  const mergedTags   = [...(primary.tags   || []), ...(secondary.tags   || []), ...(fan.tags   || [])];
 
  const mergedConsent = {
    emailOptIn:  primary.consent?.emailOptIn  || secondary.consent?.emailOptIn  || fan.consent?.emailOptIn,
    smsOptIn:    primary.consent?.smsOptIn    || secondary.consent?.smsOptIn    || fan.consent?.smsOptIn,
    consentedAt: fan.consent?.consentedAt     || primary.consent?.consentedAt   || secondary.consent?.consentedAt,
  };
 
  // 🔧 FIX: merge location arrays step-by-step, never spread arrays as objects
  const mergedLocation = mergeLocationArrays(
    mergeLocationArrays(primary.location, secondary.location),
    fan.location
  );
 
  return {
    updateOne: {
      filter: { _id: primary._id },
      update: {
        $set: {
          email: primary.email || secondary.email || fan.email,
          phone: primary.phone || secondary.phone || fan.phone,
          displayName: primary.displayName || secondary.displayName || fan.displayName,
          location: mergedLocation,
          consent:  mergedConsent,
          customFields: {
            ...(secondary.customFields || {}),
            ...(primary.customFields   || {}),
            ...(fan.customFields       || {}),
          },
          lastSyncedAt: new Date(),
        },
        $addToSet: {
          emails: { $each: mergedEmails },
          phones: { $each: mergedPhones },
          tags:   { $each: mergedTags },
        },
      },
    },
  };
};

export const softDeleteSecondaryOp = (secondary) => ({
  updateOne: {
    filter: { _id: secondary._id },
    update: {
      $set: { deletedAt: new Date() }
    }
  }
});