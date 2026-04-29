
TixMojo backend should call my redis-queue in this format
{
  "eventId": "uuid",
  "type": "ORDER_CONFIRMED",
  "version": 1,
  "emittedAt": "2026-02-20T12:00:00Z",
  "payload": { ... }
}

await crmQueue.add("CRM_EVENT", {
  eventId: randomUUID(),
  type: "ORDER_CONFIRMED",
  version: 1,
  emittedAt: new Date().toISOString(),
  payload: {
    organizerId: order.organizerId,
    userId: order.userId,
    amount: order.totalAmount,
    confirmedAt: order.confirmedAt,
  }
}, {
  jobId: eventId
});