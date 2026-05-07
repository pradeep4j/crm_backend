// controllers/events.controller.js
import mongoose from "mongoose";

// ─── Model ────────────────────────────────────────────────────────────────────
const eventSchema = new mongoose.Schema(
  {
    name:     { type: String, required: true, trim: true },
    location: { type: String, required: true, trim: true },
    venue:    { type: String, required: true, trim: true },
    date:     { type: Date,   required: true },
  },
  { timestamps: true }
);

// Index to make upcoming-event queries fast
eventSchema.index({ date: 1 });

const Event = mongoose.models.Event ?? mongoose.model("Event", eventSchema);

// ─── Validation helper ────────────────────────────────────────────────────────
function validateEventBody({ name, location, venue, date }) {
  const missing = ["name", "location", "venue", "date"].filter(
    (k) => !{ name, location, venue, date }[k]
  );
  if (missing.length) {
    return `Missing required fields: ${missing.join(", ")}`;
  }
  if (isNaN(new Date(date).getTime())) {
    return "Invalid date format.";
  }
  return null;
}

// ─── Controllers ─────────────────────────────────────────────────────────────

/**
 * GET /api/events/upcoming
 * Returns all events whose date is >= start of today, sorted ascending.
 */
export async function getUpcomingEvents(req, res) {
  try {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const events = await Event.find({ date: { $gte: startOfToday } })
      .sort({ date: 1 })
      .lean();

    return res.status(200).json(events);
  } catch (err) {
    console.error("[events] getUpcomingEvents:", err);
    return res.status(500).json({ error: "SERVER_ERROR", message: err.message });
  }
}

/**
 * POST /api/events
 * Body: { name, location, venue, date }
 */
export async function createEvent(req, res) {
  try {
    const { name, location, venue, date } = req.body;

    const validationError = validateEventBody({ name, location, venue, date });
    if (validationError) {
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", message: validationError });
    }

    const event = await Event.create({ name, location, venue, date });
    return res.status(201).json(event);
  } catch (err) {
    console.error("[events] createEvent:", err);
    return res.status(500).json({ error: "SERVER_ERROR", message: err.message });
  }
}

/**
 * PUT /api/events/:id
 * Body: any subset of { name, location, venue, date }
 */
export async function updateEvent(req, res) {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", message: "Invalid event ID." });
    }

    const { name, location, venue, date } = req.body;

    // If date is provided, validate it
    if (date && isNaN(new Date(date).getTime())) {
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", message: "Invalid date format." });
    }

    const updated = await Event.findByIdAndUpdate(
      id,
      { $set: { name, location, venue, date } },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) {
      return res
        .status(404)
        .json({ error: "EVENT_NOT_FOUND", message: "Event not found." });
    }

    return res.status(200).json(updated);
  } catch (err) {
    console.error("[events] updateEvent:", err);
    return res.status(500).json({ error: "SERVER_ERROR", message: err.message });
  }
}

/**
 * DELETE /api/events/:id
 */
export async function deleteEvent(req, res) {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", message: "Invalid event ID." });
    }

    const deleted = await Event.findByIdAndDelete(id).lean();

    if (!deleted) {
      return res
        .status(404)
        .json({ error: "EVENT_NOT_FOUND", message: "Event not found." });
    }

    return res.status(200).json({ message: "Event deleted successfully." });
  } catch (err) {
    console.error("[events] deleteEvent:", err);
    return res.status(500).json({ error: "SERVER_ERROR", message: err.message });
  }
}