import mongoose from "mongoose";
import { Order } from "../models/masterOrder.model.js";
import { Events } from "../models/masterEvents.model.js";

const { Types } = mongoose;

export const OrderService = {
  /**
   * Paginated list of orders for an org, optionally filtered by event/status/search
   */
  async getOrders({ organizationId, eventId, status, page, limit, search }) {
    const filter = {
      organizationId: new Types.ObjectId(organizationId),
    };

    if (eventId) {
      filter.eventId = new Types.ObjectId(eventId);
    }

    if (status) {
      filter.status = status;
    }

    if (search) {
      // Search by customer name OR email (case-insensitive)
      filter.$or = [
        { "customer.name": { $regex: search, $options: "i" } },
        { "customer.email": { $regex: search, $options: "i" } },
      ];
    }

    const skip = (page - 1) * limit;

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("eventId", "name dates.startUtc dates.timezone status") // pull in event name + date
        .lean(),
      Order.countDocuments(filter),
    ]);

    return {
      data: orders,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  },

  /**
   * Single order by ID — always scoped to org to prevent unauthorized access
   */
  async getOrderById({ organizationId, orderId }) {
    return Order.findOne({
      _id: new Types.ObjectId(orderId),
      organizationId: new Types.ObjectId(organizationId),
    })
      .populate("eventId", "name dates.startUtc dates.timezone locationType status")
      .lean();
  },

  /**
   * Returns distinct events (id + name) that have orders for the org.
   * Used to power the event filter dropdown.
   */
  async getEventsWithOrders({ organizationId }) {
    const orgId = new Types.ObjectId(organizationId);

    // Get the distinct eventIds that have orders for this org
    const eventIds = await Order.distinct("eventId", { organizationId: orgId });

    console.log("Distinct eventIds with orders:", eventIds);

    if (!eventIds.length) return [];

    // Fetch corresponding event docs — only what the dropdown needs
    const events = await Events.find(
      { _id: { $in: eventIds }, organizationId: orgId },
      { name: 1, "dates.startUtc": 1, "dates.timezone": 1, status: 1 }
    )
      .sort({ "dates.startUtc": -1 })
      .lean();

    return events;
  },

  /**
   * Financial summary: total revenue, order count, breakdown by status.
   * Uses the compound index { eventId, status } for performance.
   */
  async getOrdersSummary({ organizationId, eventId }) {
    const matchStage = {
      organizationId: new Types.ObjectId(organizationId),
    };

    if (eventId) {
      matchStage.eventId = new Types.ObjectId(eventId);
    }

    const pipeline = [
      { $match: matchStage },
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
          totalGross: { $sum: "$financials.grossValue" },
          totalNet: { $sum: "$financials.netValue" },
        },
      },
    ];

    const breakdown = await Order.aggregate(pipeline);

    // Reshape into a friendlier object
    const summary = {
      totalOrders: 0,
      totalGrossCents: 0,
      totalNetCents: 0,
      byStatus: {},
    };

    for (const row of breakdown) {
      summary.totalOrders += row.count;
      summary.totalGrossCents += row.totalGross;
      summary.totalNetCents += row.totalNet;
      summary.byStatus[row._id] = {
        count: row.count,
        grossCents: row.totalGross,
        netCents: row.totalNet,
      };
    }

    return summary;
  },
};