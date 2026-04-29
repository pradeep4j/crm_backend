import { Router } from "express";
import {
  getOrders,
  getOrderById,
  getEventsWithOrders,
  getOrdersSummary,
} from "../controllers/orders.controller.js";
import { protect } from "../middleware/auth.middleware.js"; // your existing auth guard

const router = Router();

// All routes require authentication
router.use(protect);

/**
 * GET /api/orders/events
 * List of events that have orders — for the filter dropdown.
 * ⚠️  Must be defined BEFORE /:orderId to avoid "events" being treated as an ID.
 */
router.get("/events", getEventsWithOrders);

/**
 * GET /api/orders/summary
 * Financial summary totals (widgets / stats cards).
 * ⚠️  Must be defined BEFORE /:orderId.
 */
router.get("/summary", getOrdersSummary);

/**
 * GET /api/orders
 * Paginated orders list.
 * Query: ?eventId=&status=&page=&limit=&search=
 */
router.get("/", getOrders);

/**
 * GET /api/orders/:orderId
 * Single order detail.
 */
router.get("/:orderId", getOrderById);

export default router;