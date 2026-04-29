import { OrganizationMapping } from "../../models/organizationMapping.model.js";
import { PlatformAccount } from "../../models/platformAccountModel.js";
import { processWebhookQueue } from "../../queues/eventbriteSync.queue.js";

/**
 * Eventbrite sends a nested URL for sub-resources, e.g.:
 *   /v3/events/123/ticket_classes/456/
 *
 * The old regex only matched the FIRST segment, so ticket_class.updated was
 * misread as resourceType="events", then the worker fetched that URL and got
 * back a ticket-class object — treating it as a new event.
 *
 * The new parser captures ALL path segments and reads the LAST resource/id
 * pair, while also preserving the parent context (parentType / parentId) for
 * sub-resources that need to be linked back to their owner.
 *
 * Intent classification (create vs update) is derived from the action string
 * and embedded in every queued job so the worker can route without re-parsing.
 */

const CREATE_ACTIONS = new Set([
  "event.created",
  "event.published",
  "order.placed",
  "ticket_class.created",
]);

function classifyIntent(action) {
  return CREATE_ACTIONS.has(action) ? "create" : "update";
}

/**
 * Parse an Eventbrite v3 API URL into its component parts.
 *
 * Examples:
 *   /v3/events/123/                         → { resourceType: "events",       resourceId: "123",       parentType: null,   parentId: null }
 *   /v3/events/123/ticket_classes/456/       → { resourceType: "ticket_classes", resourceId: "456",     parentType: "events", parentId: "123" }
 *   /v3/orders/789/attendees/321/            → { resourceType: "attendees",    resourceId: "321",       parentType: "orders", parentId: "789" }
 */
function parseResourceUrl(apiUrl) {
  // Strip protocol + host, keep only the path
  const path = apiUrl.replace(/^https?:\/\/[^/]+/, "");

  // Collect all /segment/id pairs after /v3/
  const segmentRegex = /\/([a-z_]+)\/(\d+)/g;
  const pairs = [];
  let match;
  while ((match = segmentRegex.exec(path)) !== null) {
    pairs.push({ type: match[1], id: match[2] });
  }

  if (pairs.length === 0) return { resourceType: null, resourceId: null, parentType: null, parentId: null };

  const last   = pairs[pairs.length - 1];
  const parent = pairs.length > 1 ? pairs[pairs.length - 2] : null;

  return {
    resourceType: last.type,
    resourceId:   last.id,
    parentType:   parent?.type ?? null,
    parentId:     parent?.id   ?? null,
  };
}

export const handleEventbriteWebhook = async (req, res) => {
  // Acknowledge immediately — Eventbrite requires a fast 200
  res.status(200).send("OK");

  try {
    const { api_url, config } = req.body;

    if (!api_url || !config || !config.webhook_id) {
      console.warn("[Webhook] Invalid payload received.");
      return;
    }

    const webhookId = config.webhook_id;
    const action    = config.action;
    const intent    = classifyIntent(action);

    const { resourceType, resourceId, parentType, parentId } = parseResourceUrl(api_url);

    console.log("[Webhook] Received Eventbrite webhook:", {
      api_url,
      action,
      intent,
      resourceType,
      resourceId,
      parentType,
      parentId,
      webhookId,
    });

    // Lookup the platform account that owns this webhook
    const platformAccount = await PlatformAccount.findOne({
      webhookId,
      platform: "eventbrite",
      status: "active",
    }).lean();

    if (!platformAccount) {
      console.warn(`[Webhook] Ignored unknown webhook_id: ${webhookId}`);
      return;
    }

    const userId = platformAccount.userId;

    // Fetch enabled org mappings for this account
    const enabledMappings = await OrganizationMapping.find({
      platformAccountId: platformAccount._id,
      platform: "eventbrite",
      status: "active",
      "config.webhookEnabled": { $ne: false },
    }).lean();

    if (enabledMappings.length === 0) {
      console.log(`[Webhook] No enabled organisations found for user ${userId}.`);
      return;
    }

    // Enqueue one job per org mapping
    for (const mapping of enabledMappings) {
      await processWebhookQueue.add(`webhook:${action}`, {
        apiUrl:              api_url,
        action,
        intent,           // "create" | "update"
        resourceType,     // e.g. "ticket_classes"
        resourceId,       // e.g. "456"
        parentType,       // e.g. "events"  (null for top-level resources)
        parentId,         // e.g. "123"     (null for top-level resources)
        organizationId:         mapping.organizationId,
        platformAccountId:      mapping.platformAccountId,
        externalOrganizerId:    mapping.config.activeOrganizerId,
      });

      console.log(
        `[Webhook] Queued ${action} (intent=${intent}, ${resourceType}:${resourceId}` +
        `${parentType ? `, parent=${parentType}:${parentId}` : ""}) for Org ${mapping.organizationId}`
      );
    }
  } catch (error) {
    console.error("[Webhook Controller Error]:", error);
  }
};