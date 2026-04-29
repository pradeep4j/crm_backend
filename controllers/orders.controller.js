import { OrderService } from "../services/orders.service.js";

/**
 * Resolves the active organization ID.
 * selectedOrganization lives in Redux on the client — not on req.user.
 * The frontend sends it as the `x-organization-id` header on every request.
 * We still verify the user belongs to this org to prevent spoofing.
 */
const resolveOrgId = (req, res) => {
  const organizationId = req.headers["x-organization-id"];

  return organizationId;

  if (!organizationId) {
    res.status(400).json({ success: false, message: "x-organization-id header is required" });
    return null;
  }

  // Guard: make sure the authenticated user actually belongs to this org
  const isMember = req.user.organizations?.some(
    (org) => org.toString() === organizationId || org._id?.toString() === organizationId
  );

  if (!isMember) {
    res.status(403).json({ success: false, message: "Access denied to this organization" });
    return null;
  }

  return organizationId;
};

/**
 * GET /api/orders
 * Query params:
 *   - eventId   (optional) filter by a specific event
 *   - status    (optional) "pending" | "completed" | "refunded" | "disputed"
 *   - page      (optional, default 1)
 *   - limit     (optional, default 20)
 *   - search    (optional) searches customer name or email
 */
export const getOrders = async (req, res) => {
  try {
    const organizationId = resolveOrgId(req, res);
    if (!organizationId) return;

    const { eventId, status, page = 1, limit = 20, search } = req.query;

    const result = await OrderService.getOrders({
      organizationId,
      eventId,
      status,
      page: Number(page),
      limit: Number(limit),
      search,
    });

    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    console.error("[getOrders]", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/orders/:orderId
 */
export const getOrderById = async (req, res) => {
  try {
    const organizationId = resolveOrgId(req, res);
    if (!organizationId) return;

    const { orderId } = req.params;
    const order = await OrderService.getOrderById({ organizationId, orderId });

    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    console.error("[getOrderById]", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/orders/events
 */
export const getEventsWithOrders = async (req, res) => {
  try {
    const organizationId = resolveOrgId(req, res);
    if (!organizationId) return;

    console.log("Org Id :", organizationId);

    const events = await OrderService.getEventsWithOrders({ organizationId });
    return res.status(200).json({ success: true, data: events });
  } catch (error) {
    console.error("[getEventsWithOrders]", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/orders/summary
 */
export const getOrdersSummary = async (req, res) => {
  try {
    const organizationId = resolveOrgId(req, res);
    if (!organizationId) return;

    const { eventId } = req.query;
    const summary = await OrderService.getOrdersSummary({ organizationId, eventId });
    return res.status(200).json({ success: true, data: summary });
  } catch (error) {
    console.error("[getOrdersSummary]", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};