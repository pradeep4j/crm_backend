import axios from 'axios';
import { OrganizationMapping } from '../../models/organizationMapping.model.js';
import { PlatformAccount } from '../../models/platformAccountModel.js';
import { decrypt } from '../../utils/crypto.js';

const BASE_URL = 'https://www.eventbriteapi.com/v3';
const backendBaseUrl = process.env.BACKEND_BASE_URL;

function getHeaders(token) {
  return {
    Authorization: `Bearer ${token}`
  };
}

export async function getOrganizations(token) {
  const res = await axios.get(
    `${BASE_URL}/users/me/organizations/`,
    { headers: getHeaders(token) }
  );
  console.log("Organizations response: ", res.data);

  return res.data;
}

export async function getOrganizationEvents(token, orgId, continuation) {
  const url = continuation
    ? `${BASE_URL}/organizations/${orgId}/events/?continuation=${continuation}`
    : `${BASE_URL}/organizations/${orgId}/events/`;

  const res = await axios.get(url, {
    headers: getHeaders(token)
  });

  return res.data;
}

export async function getEventAttendees(token, eventId, continuation) {
  const url = continuation
    ? `${BASE_URL}/events/${eventId}/attendees/?continuation=${continuation}`
    : `${BASE_URL}/events/${eventId}/attendees/`;

  const res = await axios.get(url, {
    headers: getHeaders(token)
  });

  return res.data;
}

export const getEventbriteOrganizersForOrg = async (userId, organizationId) => {
  try {
    const existingMapping = await OrganizationMapping.findOne({
      organizationId,
      platform: "eventbrite",
    });

    if (existingMapping) {
      return { status: "already_mapped", mapping: existingMapping };
    }

    const platformAccount = await PlatformAccount.findOne({
      userId,
      platform: "eventbrite",
      status: "active",
    });

    if (!platformAccount) {
      return {
        status: "not_connected",
        message: "User has not connected their Eventbrite account yet.",
      };
    }

    const decryptedToken = decrypt(platformAccount.accessToken);

    // Single API call — externalOrganizationId should be stored on platformAccount
    // when the user first OAuth-connects their Eventbrite account
    const { data } = await axios.get(
      `https://www.eventbriteapi.com/v3/organizations/${platformAccount.externalOrganizationId}/organizers/`,
      { headers: { Authorization: `Bearer ${decryptedToken}` } }
    );

    return {
      status: "available",
      organizers: data.organizers.map(({ id, name }) => ({ id, name })),
    };

  } catch (error) {
    console.error("Error fetching Eventbrite organizers:", error?.response?.data || error.message);
    throw new Error("Failed to fetch Eventbrite organizers.");
  }
};

export const linkEventbriteOrganizer = async (
  userId, 
  organizationId, 
  selectedOrganizerId, 
  eventbriteOrganizationId, // 👈 1. Added new parameter
  activeOrganizerName
) => {
  // 1. Verify the user has an active Eventbrite parent connection
  const platformAccount = await PlatformAccount.findOne({
    userId,
    platform: "eventbrite",
    status: "active"
  });

  if (!platformAccount) {
    throw new Error("No active Eventbrite connection found for this user.");
  }

  // 2. Create or update the mapping for this CRM organization
  const mapping = await OrganizationMapping.findOneAndUpdate(
    { 
      organizationId, 
      platform: "eventbrite" 
    },
    {
      // The ObjectId of the parent connection
      platformAccountId: platformAccount._id, 
      
      // 👈 2. Store both the Organizer ID and the Organization ID
      "config.activeOrganizerId": selectedOrganizerId,
      "config.eventbriteOrganizationId": eventbriteOrganizationId, 
      "config.activeOrganizerName": activeOrganizerName, // Store the organizer name for easier reference in the UI
      
      status: "active",
      
      // Initialize any default sync settings here
      $setOnInsert: { "config.syncAttendees": true }
    },
    { upsert: true, new: true }
  );

  return mapping;
};


// Order Syncing Services


/**
 * eventbrite.service.js
 *
 * Pure Eventbrite REST API abstraction.
 * No business logic, no DB calls – just clean, typed HTTP wrappers.
 *
 * Eventbrite API base: https://www.eventbriteapi.com/v3
 * Auth:  Bearer token (EVENTBRITE_PRIVATE_TOKEN in env)
 */

/**
 * Central fetch wrapper.
 * Throws a structured error on any non-2xx response so callers
 * can inspect error.httpStatus and error.httpBody.
 */
async function ebFetch(path, params = {}) {
  const token = process.env.EB_PRIVATE_TOKEN;
  if (!token) throw new Error("EVENTBRITE_PRIVATE_TOKEN is not set in environment.");

  const url = new URL(`${BASE_URL}${path}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

  const res = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = new Error(
      `Eventbrite API error [${res.status}]: ${body?.error_description ?? res.statusText}`
    );
    err.httpStatus = res.status;
    err.httpBody = body;
    err.failureType = "EVENTBRITE_API_ERROR";
    throw err;
  }

  return res.json();
}

// ---------------------------------------------------------------------------
// Pagination helper
// Eventbrite paginates with { pagination: { has_more_items, continuation } }
// ---------------------------------------------------------------------------

/**
 * Fetches ALL pages from a paginated Eventbrite endpoint.
 * @param {string} path  - e.g. "/organizations/:id/events/"
 * @param {string} listKey - the key in the response that holds the items array
 * @param {object} baseParams - static query params to include on every request
 * @returns {Promise<Array>} flat array of all items across all pages
 */
async function fetchAllPages(path, listKey, baseParams = {}) {
  const items = [];
  let continuation = null;

  do {
    const params = { ...baseParams };
    if (continuation) params.continuation = continuation;

    const data = await ebFetch(path, params);

    if (Array.isArray(data[listKey])) {
      items.push(...data[listKey]);
    }

    continuation = data.pagination?.has_more_items
      ? data.pagination.continuation
      : null;
  } while (continuation);

  return items;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Get all events for an Eventbrite organizer.
 * Returns both live and past events so historical orders can be synced.
 *
 * @param {string} externalOrganizerId - the Eventbrite organizer ID
 * @returns {Promise<Array>} raw Eventbrite event objects
 */
export async function fetchEventsByOrganizer(externalOrganizerId) {
  return fetchAllPages(
    `/organizations/${externalOrganizerId}/events/`,
    "events",
    {
      status: "live,started,ended,completed,canceled",
      expand: "ticket_classes,venue,attendees",
    }
  );
}

/**
 * Get all orders for a single Eventbrite event.
 *
 * @param {string} externalEventId - the Eventbrite event ID
 * @returns {Promise<Array>} raw Eventbrite order objects
 */
export async function fetchOrdersByEvent(externalEventId) {
  return fetchAllPages(
    `/events/${externalEventId}/orders/`,
    "orders",
    {
      expand: "attendees",
    }
  );
}

/**
 * Get all attendees (tickets) for a single Eventbrite event.
 *
 * @param {string} externalEventId - the Eventbrite event ID
 * @returns {Promise<Array>} raw Eventbrite attendee objects
 */
export async function fetchAttendeesByEvent(externalEventId) {
  return fetchAllPages(
    `/events/${externalEventId}/attendees/`,
    "attendees",
    {
      // Optional: You can expand ticket_classes if you need the specific 
      // name of the ticket (e.g., "General Admission") attached to the attendee, 
      // though 'ticket_class_name' is usually included by default.
      expand: "ticket_class", 
    }
  );
}

export const createEventbriteWebhook = async (
  userId, 
  organizationId, 
  eventbriteOrganizationId
) => {
  // 1. Get the user's active Eventbrite token
  const userConnection = await PlatformAccount.findOne({
    userId,
    platform: "eventbrite",
    status: "active"
  });

  if (!userConnection || !userConnection.accessToken) {
    throw new Error("No active Eventbrite connection found.");
  }

  // 2. Define the webhook payload
  // NOTE: In production, this must be your live HTTPS URL.
  // For local development, use an ngrok URL (e.g., https://1234-abcd.ngrok-free.app/api/webhooks/eventbrite)
  // const webhookPayload = {
  //   endpoint_url: `https://max-unselfish-epithetically.ngrok-free.dev/webhook/eventbrite`,
  //   actions: "order.placed,order.updated,order.refunded,event.updated",
  //   organization_id: eventbriteOrganizationId,
  // };

  const webhookPayload = {
    endpoint_url: `${backendBaseUrl}/webhook/eventbrite`,
    actions: [
      "attendee.updated",
      "attendee.checked_in",
      "attendee.checked_out",
      "event.created",
      "event.published",
      "event.unpublished",
      "event.updated",
      "order.placed",
      "order.refunded",
      "order.updated",
      "organizer.updated",
      "ticket_class.created",
      "ticket_class.deleted",
      "ticket_class.updated",
      "venue.updated"
    ].join(","), // converts array to comma-separated string
    organization_id: eventbriteOrganizationId,
  };

  // 3. Send the request to Eventbrite
  const formBody = new URLSearchParams(webhookPayload).toString();

  const decryptedToken = decrypt(userConnection.accessToken);

  const response = await fetch("https://www.eventbriteapi.com/v3/webhooks/", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${decryptedToken}`,
      "Content-Type": "application/x-www-form-urlencoded", // Eventbrite requires form-urlencoded for this endpoint
    },
    body: formBody,
  });

  if (!response.ok) {
    const errorData = await response.json();
    console.error("Eventbrite Webhook Creation Failed:", errorData);
    throw new Error("Failed to create Eventbrite webhook.");
  }

  console.log("Response : ", response);

  const webhookData = await response.json();
  const newWebhookId = webhookData.id;

  console.log(`Successfully created webhook ${newWebhookId} for user ${userId}`);

  // 4. Save the webhookId to the PlatformAccount (user level) so we can route webhooks correctly
  await PlatformAccount.findByIdAndUpdate(
    userConnection._id,
    {
      $set: { webhookId: newWebhookId }
    }
  );

  return newWebhookId;
};

export const toggleEventbriteUserWebhook = async (userId) => {
  // 1. Get the user's active Eventbrite connection
  const userConnection = await PlatformAccount.findOne({
    userId,
    platform: "eventbrite",
    status: "active"
  });

  if (!userConnection || !userConnection.accessToken) {
    throw new Error("No active Eventbrite connection found.");
  }

  // Assuming you have your decrypt function available
  const decryptedToken = decrypt(userConnection.accessToken);

  // 2. UNSUBSCRIBE: If webhookId exists, delete it from Eventbrite
  if (userConnection.webhookId) {
    const response = await fetch(`https://www.eventbriteapi.com/v3/webhooks/${userConnection.webhookId}/`, {
      method: "DELETE",
      headers: { "Authorization": `Bearer ${decryptedToken}` },
    });

    if (!response.ok) throw new Error("Failed to delete Eventbrite webhook.");

    await PlatformAccount.findByIdAndUpdate(userConnection._id, {
      $unset: { webhookId: "" }
    });

    return { status: "unsubscribed", webhookId: null };
  }

  // 3. SUBSCRIBE: If no webhookId, create a new one using the stored externalOrganizationId
  const eventbriteOrgId = userConnection.externalOrganizationId;

  if (!eventbriteOrgId) {
    throw new Error("Missing Eventbrite Organization ID. Please ensure the Eventbrite account is fully synced.");
  }

  const webhookPayload = {
    endpoint_url: `${backendBaseUrl}/webhook/eventbrite`,
    actions: [
      "attendee.updated",
      "attendee.checked_in",
      "attendee.checked_out",
      "event.created",
      "event.published",
      "event.unpublished",
      "event.updated",
      "order.placed",
      "order.refunded",
      "order.updated",
      "organizer.updated",
      "ticket_class.created",
      "ticket_class.deleted",
      "ticket_class.updated",
      "venue.updated"
    ].join(","), // converts array to comma-separated string
    organization_id: eventbriteOrgId,
  };

  const formBody = new URLSearchParams(webhookPayload).toString();

  const response = await fetch("https://www.eventbriteapi.com/v3/webhooks/", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${decryptedToken}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: formBody,
  });

  if (!response.ok) {
    const errorData = await response.json();
    console.error("Eventbrite Webhook Creation Failed:", errorData);
    throw new Error("Failed to create Eventbrite webhook.");
  }

  const webhookData = await response.json();
  const newWebhookId = webhookData.id;

  // Save the new webhook ID to the user's platform account
  await PlatformAccount.findByIdAndUpdate(userConnection._id, {
    $set: { webhookId: newWebhookId }
  });

  return { status: "subscribed", webhookId: newWebhookId };
};