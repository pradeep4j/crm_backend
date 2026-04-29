import mysql from 'mysql2/promise';
import fs from 'fs';
import { parsePhoneNumberFromString } from 'libphonenumber-js';

// =========================
// CONFIG
// =========================
const DB_CONFIG = {
  host: 'localhost',
  user: 'admin',
  password: '1234',
  database: 'tixmojo_sql'
};

// =========================
// PHONE NORMALIZATION
// =========================
const normalizePhone = (raw) => {
  if (!raw) return null;

  const cleaned = raw.replace(/[^\d+]/g, '');

  // Try AU
  let phone = parsePhoneNumberFromString(cleaned, 'AU');
  if (phone?.isValid()) return phone.number;

  // Try SG
  phone = parsePhoneNumberFromString(cleaned, 'SG');
  if (phone?.isValid()) return phone.number;

  return null;
};

// =========================
// DEDUPE
// =========================
const dedupe = (records) => {
  const map = new Map();

  for (const r of records) {
    const key = r.email || r.phone;
    if (!key) continue;

    if (!map.has(key)) {
      map.set(key, r);
    } else {
      // merge smarter
      const existing = map.get(key);
      map.set(key, {
        name: existing.name || r.name,
        email: existing.email || r.email,
        phone: existing.phone || r.phone
      });
    }
  }

  return [...map.values()];
};

// =========================
// CSV HELPER
// =========================
const toCSV = (data) => {
  const headers = ['name', 'email', 'phone'];

  const escape = (val) => {
    if (!val) return '';
    return `"${String(val).replace(/"/g, '""')}"`;
  };

  const rows = data.map(row =>
    headers.map(h => escape(row[h])).join(',')
  );

  return [headers.join(','), ...rows].join('\n');
};

// =========================
// MAIN
// =========================
const run = async () => {
  const conn = await mysql.createConnection(DB_CONFIG);

  console.log("Fetching data...");

  const [rows] = await conn.execute(`
    SELECT DISTINCT 
      b.booking_code,
      b.name,
      b.email,
      b.tel
    FROM tickets t
    JOIN bookings b 
      ON t.booking_code = b.booking_code
  `);

  console.log(`Fetched ${rows.length} rows`);

  // =========================
  // CLEAN
  // =========================
  const cleaned = rows
    .map(r => ({
      name: r.name?.trim() || null,
      email: r.email?.toLowerCase().trim() || null,
      phone: normalizePhone(r.tel)
    }))
    .filter(r => r.email || r.phone);

  console.log(`After cleaning: ${cleaned.length}`);

  // =========================
  // DEDUPE
  // =========================
  const unique = dedupe(cleaned);

  console.log(`After dedupe: ${unique.length}`);

  // =========================
  // CSV OUTPUT
  // =========================
  const csv = toCSV(unique);

  fs.writeFileSync('clean_contacts_for_all_payments.csv', csv);

  console.log("✅ Saved to clean_contacts.csv");

  await conn.end();
};

run().catch(console.error);