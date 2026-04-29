import mysql from "mysql2/promise";
import "dotenv/config";

import { FanProfile } from "../models/fanProfile.js";
import { TixmojoPhpTickets } from "../models/TixmojoPhpTickets.model.js";
import Organization from "../models/organization.model.js";

// ===== EXPORTED FUNCTION =====
// organizationId is passed in so this can be called from the worker
// (falls back to BCX_ORG_ID env var for standalone runs)
export async function migrate(organizationId) {
  if (!organizationId) throw new Error("organizationId is required");

  const org = await Organization.findById(organizationId);
  
  if (org && org.name?.trim().toLowerCase() !== "bollywoodclubx") {
    console.log(`⏩ Skipping MySQL migration: Not applicable to ${org?.name || 'Unknown Org'}`);
    return { skipped: true, upserted: 0, reason: "Organization is not BollywoodClubX" };
  }

  // ===== Connect MySQL =====
  const mysqlConn = await mysql.createConnection({
    host: "127.0.0.1",
    user: "admin",
    password: "1234",
    database: "tixmojo_sql",
  });

  console.log("✅ MySQL connected");

  try {
    // ===== STEP 1: Fetch data =====
    const [rows] = await mysqlConn.execute(`
      SELECT
        b.email,
        b.tel,
        b.booking_code,
        b.tickets_amount,
        b.created_at,
        e.id   AS event_id,
        e.name AS event_name,
        t.id   AS ticket_id,
        t.row_name,
        t.place_name,
        t.refund_date,
        t.scan_status,
        s.fan_zone_name
      FROM bookings b
      LEFT JOIN events e  ON b.event_id      = e.id
      LEFT JOIN tickets t ON t.booking_code  = b.booking_code
      LEFT JOIN seats   s ON t.seat_id       = s.id
      WHERE (b.email IS NOT NULL AND b.tel IS NOT NULL)
    `);

    console.log(`📦 Rows fetched: ${rows.length}`);

    // ===== STEP 2: Group by booking_code =====
    const grouped = {};

    for (const row of rows) {
      const key = row.booking_code;
      if (!grouped[key]) {
        grouped[key] = {
          email: row.email?.toLowerCase().trim(),
          phone: row.tel?.trim(),
          booking_code: row.booking_code,
          event: { id: row.event_id, name: row.event_name },
          amount: { total: row.tickets_amount },
          date: new Date(row.created_at),
          tickets: [],
        };
      }
      if (row.ticket_id) {
        grouped[key].tickets.push({
          ticket_id: row.ticket_id,
          label: row.fan_zone_name || "Unknown",
          status: row.refund_date ? 0 : 1,
          scan_status: row.scan_status ?? 0,
          number: `${row.row_name || ""}-${row.place_name || ""}`,
        });
      }
    }

    const allBookings = Object.values(grouped);
    console.log(`📊 Grouped bookings: ${allBookings.length}`);

    // ===== STEP 2.5: Skip already-migrated booking_codes =====
    const existingDocs = await TixmojoPhpTickets.find({
      booking_code: { $in: allBookings.map((b) => b.booking_code) },
    })
      .select("booking_code")
      .lean();

    const existingCodesSet = new Set(existingDocs.map((d) => d.booking_code));
    const newBookings = allBookings.filter(
      (b) => !existingCodesSet.has(b.booking_code)
    );

    console.log(
      `⏩ Skipped ${existingCodesSet.size} existing. Processing ${newBookings.length} new.`
    );

    if (newBookings.length === 0) {
      console.log("✅ No new records to migrate.");
      return { skipped: existingCodesSet.size, upserted: 0 };
    }

    // ===== STEP 3: Bulk-fetch existing FanProfiles =====
    // We match on BOTH email and phone in a single query so we never
    // pull the same profile twice and don't miss contacts that only
    // have one of the two identifiers populated in Mongo.
    const emails = [...new Set(newBookings.map((b) => b.email).filter(Boolean))];
    const phones = [...new Set(newBookings.map((b) => b.phone).filter(Boolean))];

    const existingContacts = await FanProfile.find({
      $or: [
        { email: { $in: emails } },
        { phone: { $in: phones } },
      ],
    });

    // Build lookup maps keyed by normalised email AND phone.
    // A single FanProfile can appear in BOTH maps — that is intentional.
    // When a booking matches on email we get the right profile; when
    // the next booking only has a phone that matches the same profile
    // we still find it and reuse the same _id, preventing duplicates.
    const emailMap = new Map(); // email  → FanProfile doc
    const phoneMap = new Map(); // phone  → FanProfile doc

    for (const contact of existingContacts) {
      if (contact.email) emailMap.set(contact.email, contact);
      if (contact.phone) phoneMap.set(contact.phone, contact);
    }

    // ===== STEP 4: Resolve or create FanProfile per booking =====
    const finalDocs = [];

    for (const booking of newBookings) {
      // Priority: email first, phone second.
      // This means a booking whose email matches an existing contact
      // won't accidentally create a duplicate even if the phone differs.
      let contact =
        (booking.email && emailMap.get(booking.email)) ||
        (booking.phone && phoneMap.get(booking.phone));

      if (!contact) {
        // No existing profile found on either identifier — create one.
        contact = await FanProfile.create({
          email: booking.email,
          phone: booking.phone,
          organizationId,
          source: "import",
          status: "booked_from_migration"
        });
      } else {
        // Profile found — patch any missing identifier so future bookings
        // can match on whichever field they carry.
        const updates = {};
        if (!contact.email && booking.email) updates.email = booking.email;
        if (!contact.phone && booking.phone) updates.phone = booking.phone;
        if (Object.keys(updates).length > 0) {
          await FanProfile.updateOne({ _id: contact._id }, { $set: updates });
          Object.assign(contact, updates); // keep the in-memory doc fresh
        }
      }

      // Register BOTH identifiers so later bookings in this same batch
      // that share only one of them still resolve to the same contact.
      if (booking.email) emailMap.set(booking.email, contact);
      if (booking.phone) phoneMap.set(booking.phone, contact);

      finalDocs.push({
        contact_id: contact._id,
        organizationId,
        email: booking.email,
        phone: booking.phone,
        booking_code: booking.booking_code,
        event: booking.event,
        tickets: booking.tickets,
        amount: booking.amount,
        date: booking.date,
        source: "legacy_mysql",
      });
    }

    console.log(`🚀 Upserting ${finalDocs.length} documents…`);

    // ===== STEP 5: Upsert =====
    // Uses booking_code as the idempotency key.
    // ordered: false lets the remaining ops continue even if one fails.
    const bulkOps = finalDocs.map((doc) => ({
      updateOne: {
        filter: { booking_code: doc.booking_code },
        update: { $set: doc },
        upsert: true,
      },
    }));

    const bulkResult = await TixmojoPhpTickets.bulkWrite(bulkOps, {
      ordered: false,
    });

    const stats = {
      skipped: existingCodesSet.size,
      upserted: bulkResult.upsertedCount,
      modified: bulkResult.modifiedCount,
    };

    console.log("✅ Migration complete!", stats);
    return stats;
  } finally {
    await mysqlConn.end();
  }
}

// ===== STANDALONE RUNNER =====
// Only runs when executed directly: node jobs/migrate.js
if (process.argv[1].endsWith("migrate.js")) {
  import("../config/db.js").then(({ connectDB }) =>
    connectDB()
      .then(() => migrate())
      .then(() => process.exit(0))
      .catch((err) => {
        console.error("❌ Error:", err);
        process.exit(1);
      })
  );
}