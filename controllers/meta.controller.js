import { crmQueue } from "../queues/crm.queue.js";
import { CRM_EVENT_TYPES } from "../types/crmEvents.types.js";
import { v4 as uuidv4 } from "uuid";

/**
 * GET /api/meta/webhook
 * Meta verification handshake — must respond with hub.challenge
 */
export const verifyWebhook = (req, res) => {
  const VERIFY_TOKEN = process.env.META_WEBHOOK_VERIFY_TOKEN;

  const mode      = req.query["hub.mode"];
  const token     = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    console.log("[Meta Webhook] Verification successful");
    return res.status(200).send(challenge);
  }

  console.warn("[Meta Webhook] Verification failed — token mismatch");
  return res.sendStatus(403);
};

/**
 * POST /api/meta/webhook
 * Receives leadgen events from Meta.
 * Responds immediately, then enqueues a FACEBOOK_LEAD_RECEIVED event
 * into the shared crmQueue so the existing CRM worker handles it
 * without any special-casing.
 */
export const handleWebhook = async (req, res) => {
  // Must respond before any async work — Meta retries if no response within 5s
  res.sendStatus(200);
  console.log("[Meta Webhook] Received webhook request");

  const body = req.body;

  if (body.object !== "page") {
    console.warn("[Meta Webhook] Unexpected object type:", body.object);
    return;
  }

  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== "leadgen") continue;

      const { leadgen_id, form_id, page_id } = change.value;

      if (!leadgen_id || !page_id) {
        console.warn("[Meta Webhook] Missing fields in payload", change.value);
        continue;
      }

      // Wrap as a standard CRM event — the worker handles it like any other event
      const event = {
        eventId:   uuidv4(),
        type:      CRM_EVENT_TYPES.FACEBOOK_LEAD_RECEIVED,
        version:   "1.0",
        emittedAt: new Date().toISOString(),
        payload: {
          leadgen_id,
          form_id:  form_id || null,
          page_id,
        },
      };

      await crmQueue.add("crmQueue", event);

      console.log(`[Meta Webhook] Enqueued FACEBOOK_LEAD_RECEIVED — leadgen_id: ${leadgen_id}`);
    }
  }
};

// controllers/webhook.controller.js

export const verifyWhatsappWebhook = (req, res) => {
  const mode = Array.isArray(req.query["hub.mode"])
    ? req.query["hub.mode"][0]
    : req.query["hub.mode"];

  const token = Array.isArray(req.query["hub.verify_token"])
    ? req.query["hub.verify_token"][0]
    : req.query["hub.verify_token"];

  const challenge = Array.isArray(req.query["hub.challenge"])
    ? req.query["hub.challenge"][0]
    : req.query["hub.challenge"];

  if (mode === "subscribe" && token === process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN) {
    console.log("Meta webhook verified successfully");
    return res.status(200).send(challenge);
  }

  console.error("Meta webhook verification failed", {
    mode,
    tokenReceived: token,
  });

  return res.sendStatus(403);
};

export const handleWebhookEvent = (req, res) => {
  console.log("Meta webhook event received:");
  console.log(JSON.stringify(req.body, null, 2));

  // TODO: Extract metadata.phone_number_id here
  // query the database to find the tenant, and route the message accordingly

  // Always acknowledge immediately to prevent Meta from retrying
  return res.sendStatus(200);
};