// eventbrite.controller.js
import crypto from 'crypto';
import { exchangeCodeForToken } from '../services/eventbrite/oauth.service.js';
import { PlatformConnection } from '../models/platformConnectionModel.js';
import { PlatformAccount } from '../models/platformAccountModel.js';
import { getOrganizations, getEventAttendees, getOrganizationEvents, getEventbriteOrganizersForOrg, linkEventbriteOrganizer, createEventbriteWebhook, toggleEventbriteUserWebhook } from '../services/eventbrite/eventbrite.service.js';
import { decrypt } from '../utils/crypto.js';
import mongoose from 'mongoose';
import { syncEventsQueue } from '../queues/eventbriteSync.queue.js';
import { OrganizationMapping } from '../models/organizationMapping.model.js';

async function getUserToken(userId) {
  const connection = await PlatformConnection.findOne({
    userId,
    platform: 'eventbrite',
    status: 'active'
  });

  if (!connection) {
    throw new Error('Eventbrite not connected');
  }

  const decryptedToken = decrypt(connection.userAccessToken);

  return decryptedToken;
}

export const startEventbriteOAuth = (req, res) => {
    console.log("Starting Eventbrite OAuth Flow");
  const state = crypto.randomBytes(16).toString('hex');

  // store state in session or signed cookie
  res.cookie('eb_oauth_state', state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: false,      // VERY IMPORTANT on localhost
    path: '/',
    });

  console.log("Generated state:", state);

  req.session.eb_oauth_userId = req.user._id;

  const scopes = [
    'event_management',
    'organizer_read',
    'event_read',
    'user_read',
    'attendee_read',
    'order_read'
  ].join(' ');

  const url = `https://www.eventbrite.com/oauth/authorize?response_type=code&client_id=${process.env.EB_API_KEY}&redirect_uri=${process.env.EB_REDIRECT_URI}&scope=${encodeURIComponent(scopes)}&state=${state}`;

  res.redirect(url);
};

export const eventbriteCallback = async (req, res) => {
  const { code, state } = req.query;
  const storedState = req.cookies.eb_oauth_state;
  console.log("Received OAuth callback with code:", code, "and state:", state);
  
  const userId = req.session.eb_oauth_userId;
  console.log("Stored userId:", userId);
  if (!state || state !== storedState) {
    return res.status(400).json({ error: 'Invalid OAuth state' });
  }

  try {
    // console.log("User: ", req.user);
    const result = await exchangeCodeForToken(code, userId);

    res.redirect(`${process.env.FRONTEND_URL}/integrations?success=true`);

  } catch (err) {
    console.error(err);
    res.redirect(`${process.env.FRONTEND_URL}/integrations?error=true`);
  }
};

export const getEventbriteStatus = async (req, res) => {
  try {
    const connection = await PlatformConnection.findOne({
      userId: req.user.id,
      platform: 'eventbrite',
    });

    if (!connection || connection.status !== 'active') {
      return res.json({
        connected: false,
        account: null,
      });
    }

    // Fetch organizer metadata
    const account = await PlatformAccount.findOne({
      userId: req.user.id,
      platform: 'eventbrite',
      status: 'active',
    }).select('platformAccountId accountName profilePicture');

    return res.json({
      connected: true,
      account: account || null,
    });

  } catch (error) {
    console.error('Eventbrite Status Error:', error);
    res.status(500).json({ message: 'Failed to fetch Eventbrite status' });
  }
};

export const getEventbriteIntegrationStatus = async (req, res) => {
  try {
    const userId = req.user._id;
    const { organizationId } = req.params;

    if (!organizationId) {
      return res.status(400).json({ error: "Organization ID is required" });
    }

    // 1. Check if the User has connected their Eventbrite account at all
    const userConnection = await PlatformAccount.findOne({
      userId,
      platform: "eventbrite",
      status: "active"
    });

    if (!userConnection) {
      return res.status(200).json({ 
        connected: false, 
        message: "No active Eventbrite connection found for user." 
      });
    }

    // 2. Check if this specific Organization has been mapped
    const mapping = await OrganizationMapping.findOne({
      organizationId,
      platform: "eventbrite",
      status: "active"
    }).lean();

    if (mapping) {
      // 🎯 Unified State: Connected AND Mapped
      // Check if the user's platform account has a webhook subscription
      const platformAccount = await PlatformAccount.findOne({
        userId,
        platform: "eventbrite",
        status: "active"
      }).lean();

      return res.status(200).json({
        connected: true,
        isMapped: true,
        webhookActive: !!platformAccount?.webhookId, // Boolean check for webhook at user level
        webhookEnabled: mapping.config?.webhookEnabled !== false, // Check org-level toggle
        mapping: mapping, // Contains activeOrganizerId, etc.
      });
    }

    // 3. If connected but NOT mapped, fetch the organizers for the dropdown
    // (This calls your existing service function to hit the Eventbrite API)
    const result = await getEventbriteOrganizersForOrg(userId, organizationId);

    return res.status(200).json({
      connected: true,
      isMapped: false,
      webhookActive: false,
      organizers: result.organizers || [],
    });

  } catch (error) {
    console.error("Controller Error - getEventbriteIntegrationStatus:", error);
    return res.status(500).json({ error: "An internal server error occurred." });
  }
};

export const disconnectEventbrite = async (req, res) => {
  try {
    const connection = await PlatformConnection.findOne({
      userId: req.user.id,
      platform: 'eventbrite',
    });

    if (!connection) {
      return res.status(404).json({ message: 'Not connected' });
    }

    // OPTIONAL: Attempt revoke on Eventbrite side
    // const decryptedToken = decrypt(connection.userAccessToken);
    // await eventbriteOAuth.revokeToken(decryptedToken);

    // Soft revoke connection
    connection.status = 'suspended';
    // connection.userAccessToken = null;
    // connection.refreshToken = null;
    // connection.tokenExpiry = null;
    await connection.save();

    // Soft revoke all associated accounts
    await PlatformAccount.updateMany(
      {
        userId: req.user.id,
        platform: 'eventbrite',
      },
      { status: 'revoked' }
    );

    return res.json({ success: true });

  } catch (error) {
    console.error('Eventbrite Disconnect Error:', error);
    res.status(500).json({ message: 'Failed to disconnect Eventbrite' });
  }
};

export const getOrganizationsController = async (req, res) => {
  try {
    const token = await getUserToken(req.user.id);
    console.log("User token:", token);

    const data = await getOrganizations(token);

    console.log("Controller received:", data);

    res.json(data.organizations);

  } catch (error) {
    console.error("FULL ERROR:", error.response?.data || error);
    res.status(500).json({
      message: error.response?.data || error.message
    });
  }
};

export const getEvents = async (req, res) => {
  try {
    const { orgId } = req.params;
    const { continuation } = req.query;

    const token = await getUserToken(req.user.id);

    const data = await getOrganizationEvents(
      token,
      orgId,
      continuation
    );

    res.json({
      events: data.events,
      pagination: data.pagination
    });

  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getAttendees = async (req, res) => {
  try {
    const { eventId } = req.params;
    const { continuation } = req.query;

    const token = await getUserToken(req.user.id);

    const data = await getEventAttendees(
      token,
      eventId,
      continuation
    );

    res.json({
      attendees: data.attendees,
      pagination: data.pagination
    });

  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const fetchEventbriteOrganizers = async (req, res) => {
  try {
    // Assuming you have an auth middleware that populates req.user
    const userId = req.user._id; 
    const { organizationId } = req.params;

    if (!organizationId) {
      return res.status(400).json({ error: "Organization ID is required" });
    }

    const result = await getEventbriteOrganizersForOrg(userId, organizationId);

    // Handle the specific states returned by our service
    if (result.status === "not_connected") {
      return res.status(404).json({ 
        connected: false, 
        message: result.message 
      });
    }

    if (result.status === "already_mapped") {
      return res.status(200).json({ 
        connected: true, 
        isMapped: true, 
        mapping: result.mapping 
      });
    }

    // Return the list of organizers for the dropdown UI
    return res.status(200).json({
      connected: true,
      isMapped: false,
      organizers: result.organizers,
    });

  } catch (error) {
    console.error("Controller Error - fetchEventbriteOrganizers:", error);
    return res.status(500).json({ error: "An internal server error occurred." });
  }
};

export const saveEventbriteMapping = async (req, res) => {
  try {
    const userId = req.user._id; 
    const { organizationId } = req.params; // Tixmojo Organization ID
    const { activeOrganizerId, activeOrganizerName } = req.body; // Eventbrite Organizer ID

    if (!organizationId || !activeOrganizerId) {
      return res.status(400).json({ 
        error: "Organization ID and Eventbrite Organizer ID are required." 
      });
    }
    
    // 1. Retrieve the user's Eventbrite token from your database.
    // (You will need to adjust this DB call to match wherever you store their OAuth token)
    // const userConnection = await getUserEventbriteToken(userId); 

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

    // 2. Ping Eventbrite to get the user's organizations
    const ebResponse = await fetch("https://www.eventbriteapi.com/v3/users/me/organizations/", {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${decryptedToken}`,
        "Content-Type": "application/json"
      }
    });

    if (!ebResponse.ok) {
      throw new Error(`Eventbrite API Error: ${ebResponse.statusText}`);
    }

    const ebData = await ebResponse.json();
    console.log("Eventbrite Organizations Response:", ebData);

    // 3. Extract the Eventbrite Organization ID.
    // Users can technically belong to multiple Eventbrite orgs, but for most creators, 
    // it's just the first one in the array.
    const eventbriteOrganizationId = ebData.organizations[0]?.id;

    if (!eventbriteOrganizationId) {
      return res.status(400).json({ error: "Could not find a valid Eventbrite Organization for this user." });
    }

    console.log(`Saving mapping: TixmojoOrg=${organizationId}, EB_Organizer=${activeOrganizerId}, EB_Org=${eventbriteOrganizationId}`);

    // ====================================================================

    // Pass the new eventbriteOrganizationId into your service function
    const mapping = await linkEventbriteOrganizer(
      userId, 
      organizationId, // Tixmojo Org ID
      activeOrganizerId, // Eventbrite ORGANIZER ID
      eventbriteOrganizationId, // Eventbrite ORGANIZATION ID
      activeOrganizerName 
    );

    return res.status(200).json({
      success: true,
      message: "Successfully linked Eventbrite organizer.",
      mapping
    });

  } catch (error) {
    console.error("Controller Error - saveEventbriteMapping:", error);
    
    if (error.message === "No active Eventbrite connection found for this user.") {
      return res.status(404).json({ error: error.message });
    }
    
    return res.status(500).json({ error: "An internal server error occurred." });
  }
};

// Sync Events

/**
 * POST /api/integrations/eventbrite/sync
 */
export async function triggerEventbriteSync(req, res) {
  try {
    // Tixmojo Organization ObjectId
    const { organizationId: selectedOrganizationId } = req.params;
 
    // ── 1. Validate input ───────────────────────────────────────────────────
    if (!selectedOrganizationId) {
      return res.status(400).json({
        success: false,
        message: "selectedOrganizationId is required.",
      });
    }
 
    if (!mongoose.Types.ObjectId.isValid(selectedOrganizationId)) {
      return res.status(400).json({
        success: false,
        message: "selectedOrganizationId must be a valid MongoDB ObjectId.",
      });
    }

    console.log("Seleceted Org: ", selectedOrganizationId);
 
    // ── 2. Resolve the Eventbrite organizer ID for this organization ────────
    const { 
      externalOrganizerId, // Eventbrite Organizer ID
      eventbriteOrganizationId // Eventbrite Organization ID
    } = await resolveEventbriteOrganizerId(selectedOrganizationId);

    if (!externalOrganizerId) {
      return res.status(404).json({
        success: false,
        message:
          "No Eventbrite integration found for this organization. Please connect your Eventbrite account first.",
      });
    }
 
    // ── 3. Enqueue the sync-events job ──────────────────────────────────────
    const job = await syncEventsQueue.add(
      // Job name – useful for filtering in Bull Board
      `sync-events:org=${selectedOrganizationId}`,
      {
        organizationId: selectedOrganizationId,
        externalOrganizerId, 
        eventbriteOrganizationId
      },
      {
        // Deduplicate: if a sync for this org is already queued/running,
        // don't add a second one (prevents stampedes from double-clicks)
        jobId: `eventbrite-sync-${selectedOrganizationId}-${Date.now()}`,
      }
    );
 
    // ── 4. Respond immediately ──────────────────────────────────────────────
    return res.status(202).json({
      success: true,
      message:
        "Eventbrite sync started. Events and orders will be imported asynchronously.",
      jobId: job.id,
    });
  } catch (err) {
    console.error("[eventbriteSync.controller] Unexpected error:", err.message);
    return res.status(500).json({
      success: false,
      message: "An unexpected error occurred while starting the sync.",
    });
  }
}
 
// ---------------------------------------------------------------------------
// Stub – replace with your real Integration model lookup
// ---------------------------------------------------------------------------
 
/**
 * Returns the Eventbrite organizer ID for the given internal org ID,
 * or null if no integration exists.
 *
 * @param {string} organizationId
 * @returns {Promise<string|null>}
 */
export const resolveEventbriteOrganizerId = async (organizationId) => {
  const mapping = await OrganizationMapping.findOne({ 
    organizationId, 
    platform: "eventbrite",
    status: "active"
  });

  if (!mapping || !mapping.config) {
    return {}; // Return empty object if nothing is found
  }

  // Return both IDs from the config object we set up earlier
  return {
    externalOrganizerId: mapping.config.activeOrganizerId,
    eventbriteOrganizationId: mapping.config.eventbriteOrganizationId
  };
};


export const subscribeToEventbriteWebhook = async (req, res) => {
  try {
    const userId = req.user._id; 
    const { organizationId } = req.params;

    // 1. Validate input
    if (!organizationId || !mongoose.Types.ObjectId.isValid(organizationId)) {
      return res.status(400).json({ 
        success: false,
        error: "A valid Organization ID is required." 
      });
    }

    console.log(`[Webhook Controller] Subscribing Tixmojo Org: ${organizationId}`);

    // 2. Fetch the mapping to get the Eventbrite Organization ID we saved earlier
    const mapping = await OrganizationMapping.findOne({
      organizationId,
      platform: "eventbrite",
      status: "active"
    });

    if (!mapping || !mapping.config || !mapping.config.eventbriteOrganizationId) {
      return res.status(404).json({ 
        success: false,
        error: "Eventbrite integration is incomplete. Please link an organizer first." 
      });
    }

    const eventbriteOrganizationId = mapping.config.eventbriteOrganizationId;

    // 3. Call the service function to create the webhook
    const webhookId = await createEventbriteWebhook(
      userId,
      organizationId,
      eventbriteOrganizationId
    );

    // 4. Respond to the frontend
    return res.status(200).json({
      success: true,
      message: "Successfully subscribed to Eventbrite webhooks.",
      webhookId
    });

  } catch (error) {
    console.error("[Webhook Controller] Error:", error);

    if (error.message.includes("No active Eventbrite connection")) {
      return res.status(401).json({ success: false, error: error.message });
    }

    return res.status(500).json({ 
      success: false, 
      error: "An internal server error occurred while setting up the webhook." 
    });
  }
};

export const toggleOrgWebhookSyncController = async (req, res) => {
  try {
    const { organizationId } = req.params;
    // You can pass the desired state from the frontend, or just toggle whatever is in the DB
    const { isActive } = req.body; 
    console.log("Setting Org Webhook sync to: ", isActive);

    if (!organizationId) {
      return res.status(400).json({ success: false, error: "Organization ID is required." });
    }

    const mapping = await OrganizationMapping.findOne({
      organizationId,
      platform: "eventbrite",
      status: "active"
    });

    if (!mapping) {
      return res.status(404).json({ success: false, error: "Eventbrite integration not found for this organization." });
    }

    // Update the flag that tells your webhook receiver whether to process events for this org
    mapping.config.webhookEnabled = isActive !== undefined ? isActive : !mapping.config.webhookEnabled;
    await mapping.save();

    return res.status(200).json({
      success: true,
      message: `Organization sync is now ${mapping.config.webhookEnabled ? 'active' : 'paused'}.`,
      webhookEnabled: mapping.config.webhookEnabled
    });

  } catch (error) {
    console.error("[Org Webhook Controller] Error:", error);
    return res.status(500).json({ success: false, error: "Server error toggling organization sync." });
  }
};


export const toggleUserWebhookController = async (req, res) => {
  try {
    const userId = req.user._id; 
    const result = await toggleEventbriteUserWebhook(userId);

    return res.status(200).json({
      success: true,
      message: `Successfully ${result.status} Eventbrite webhooks.`,
      ...result
    });

  } catch (error) {
    console.error("[User Webhook Controller] Error:", error);
    if (error.message.includes("No active Eventbrite connection")) {
      return res.status(401).json({ success: false, error: error.message });
    }
    return res.status(500).json({ success: false, error: "Server error setting up the user webhook." });
  }
};