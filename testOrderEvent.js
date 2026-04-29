// testOrderEvent.js
import { crmQueue } from "./queues/crm.queue.js";
import { randomUUID } from "crypto";

await crmQueue.add("CRM_EVENT", {
  eventId: randomUUID(),
  type: "ORDER_CONFIRMED",
  version: 1,
  emittedAt: new Date().toISOString(),
  payload: {
    organizerId: "6992b1e0dbdb9934f78c5ace",
    userId: "700000000000000000000001",
    _id: "6996d7ebef9f0f36d18fc74a",
    amount: 1000,
    confirmedAt: new Date(),
  }
});