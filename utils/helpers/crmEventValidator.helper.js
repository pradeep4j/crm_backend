import { CRM_EVENT_TYPES } from "../../types/crmEvents.types.js";

export const validateCRMEvent = (event) => {
  if (!event) throw new Error("Event missing");

  const { eventId, type, version, emittedAt, payload } = event;

  if (!eventId) throw new Error("eventId required");
  if (!type || !CRM_EVENT_TYPES[type])
    throw new Error(`Invalid event type: ${type}`);
  if (!version) throw new Error("version required");
  if (!emittedAt) throw new Error("emittedAt required");
  if (!payload) throw new Error("payload required");

  return true;
};