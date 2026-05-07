// routes/events.routes.js
import { Router } from "express";
import {
  getUpcomingEvents,
  createEvent,
  updateEvent,
  deleteEvent,
} from "../controllers/eventsPage.controller.js";

const router = Router();

// GET  /api/events/upcoming  → all events whose date >= today
router.get("/upcoming", getUpcomingEvents);

// POST /api/events            → create a new event
router.post("/", createEvent);

// PUT  /api/events/:id        → update an event by _id
router.put("/:id", updateEvent);

// DELETE /api/events/:id      → delete an event by _id
router.delete("/:id", deleteEvent);

export default router;

// ─── Registration in your main app.js / server.js ────────────────────────────
//
//  import eventsRouter from "./routes/events.routes.js";
//  app.use("/api/events", eventsRouter);