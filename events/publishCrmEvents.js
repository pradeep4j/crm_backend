import { crmQueue } from "../queues/crm.queue.js";
import { randomUUID } from "crypto";

export const publishCRMEvent = async ({
  type,
  payload,
  version = 1,
}) => {
  const eventId = randomUUID();

  const event = {
    eventId,
    type,
    version,
    emittedAt: new Date().toISOString(),
    payload,
  };

  await crmQueue.add("CRM_EVENT", event, {
    jobId: eventId, // prevents duplicate insertion
  });

  return eventId;
};