import axios from "axios";
import { PlatformConnection } from "../../models/platformConnectionModel.js";
import { encrypt, decrypt } from "../../utils/crypto.js";
import Organization from "../../models/organization.model.js";
import { google } from 'googleapis';

const GOOGLE_TOKEN_URL   = "https://oauth2.googleapis.com/token";
const GOOGLE_FORMS_API   = "https://forms.googleapis.com/v1/forms";

// ---------------------------------------------------------------------------
// Internal: resolve org → parent user ID
// ---------------------------------------------------------------------------

/**
 * Given an organizationId, return the _id of the parent/owner user.
 * Adjust the field name (createdBy / ownerId / userId) to match your
 * Organization model.
 *
 * @param {string|import("mongoose").Types.ObjectId} organizationId
 * @returns {Promise<import("mongoose").Types.ObjectId>}
 */
async function resolveParentUserId(organizationId) {
  const org = await Organization.findById(organizationId)
    .select("owner")
    .lean();

  if (!org) throw new Error(`Organization ${organizationId} not found.`);
  console.log("Organization : ", org);

  const parentUserId = org.owner;
  if (!parentUserId) {
    throw new Error(
      "Organization has no owner reference. " +
        "Check your Organization model for createdBy / ownerId / userId."
    );
  }

  return parentUserId;
}

// ---------------------------------------------------------------------------
// Internal: get a valid (refreshed if needed) access token for a user
// Reads from PlatformConnection, refreshes via refresh token if expired,
// and persists the new token back — mirroring your refreshAccessToken pattern.
// ---------------------------------------------------------------------------

/**
 * @param {string|import("mongoose").Types.ObjectId} userId
 * @returns {Promise<string>} plain-text access token
 */
export async function getValidAccessToken(userId) {
  const connection = await PlatformConnection.findOne({
    userId,
    platform: "google",
    status:   "active",
  });

  if (!connection) {
    throw new Error(
      "No active Google connection found for this account owner. " +
        "Please connect Google from account settings first."
    );
  }

  // Check whether the stored access token is still valid (with 60s buffer)
  const isExpired =
    !connection.tokenExpiry ||
    connection.tokenExpiry.getTime() < Date.now() + 60_000;

  if (!isExpired) {
    // Token is still fresh — decrypt and return directly
    return decrypt(connection.userAccessToken);
  }

  // ── Token expired: use refresh token to get a new one ───────────────────
  if (!connection.refreshToken?.encrypted) {
    throw new Error(
      "Google access token is expired and no refresh token is stored. " +
        "The account owner needs to reconnect Google."
    );
  }

  const refreshToken = decrypt(connection.refreshToken);

  const { data } = await axios.post(GOOGLE_TOKEN_URL, {
    client_id:     process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type:    "refresh_token",
  });

  const { access_token, expires_in } = data;

  // Persist the new access token — mirrors your refreshAccessToken() pattern
  connection.userAccessToken = encrypt(access_token);
  connection.tokenExpiry     = new Date(Date.now() + expires_in * 1000);
  connection.refreshCount    = (connection.refreshCount ?? 0) + 1;
  connection.lastRefreshed   = new Date();
  await connection.save();

  return access_token;
}

// ---------------------------------------------------------------------------
// Field type mapper
// Converts your internal field schema → Google Forms API Item object
// ---------------------------------------------------------------------------

/**
 * @param {object} field — one entry from form.fields
 * @returns {object}     — Google Forms API Item
 */
export function mapFieldToGoogleItem(field) {
  const title = field.label?.trim() || "Untitled Field";

  switch (field.type) {
    case "input":
      return {
        title,
        questionItem: {
          question: {
            required: field.required ?? false,
            textQuestion: {
              paragraph: false, // single-line text
            },
          },
        },
      };

    case "dropdown":
      return {
        title,
        questionItem: {
          question: {
            required: field.required ?? false,
            choiceQuestion: {
              type: "DROP_DOWN",
              options: (field.options ?? [])
                .filter((opt) => opt?.trim())          // remove blank options
                .map((opt) => ({ value: opt.trim() })), // ← must be objects
            },
          },
        },
      };

    case "label":
      // Google has no plain label — use a section header (textItem)
      return {
        title,
        textItem: {}, // renders as a section title / description block
      };

    default:
      // Fallback to a short-answer question so the batch never breaks
      return {
        title,
        questionItem: {
          question: {
            required: false,
            textQuestion: { paragraph: false },
          },
        },
      };
  }
}

// ---------------------------------------------------------------------------
// createGoogleForm
// Public export — called directly by the form controller
// ---------------------------------------------------------------------------

/**
 * Create a Google Form for the parent user of the given org.
 *
 * Flow:
 *   1. Resolve organizationId → parent userId
 *   2. Load + (if needed) refresh the access token from PlatformConnection
 *   3. POST to Google Forms API to create the form (title only — API requirement)
 *   4. PATCH via batchUpdate to add description + all field items
 *
 * On any Google API error the exception propagates to the controller,
 * which catches it and saves googleSyncError on the MongoDB document.
 *
 * @param {{
 *   title:          string,
 *   description?:   string,
 *   fields:         object[],
 *   organizationId: string | import("mongoose").Types.ObjectId
 * }} opts
 *
 * @returns {Promise<{ googleFormId: string, googleFormUrl: string }>}
 */

export async function createGoogleForm({ title, description, fields, organizationId }) {
  const parentUserId = await resolveParentUserId(organizationId);
  const accessToken  = await getValidAccessToken(parentUserId);
  const authHeader   = { Authorization: `Bearer ${accessToken}` };

  // 1. Create the bare form
  const createRes = await axios.post(
    'https://forms.googleapis.com/v1/forms',
    { info: { title } },
    { headers: { ...authHeader, "Content-Type": "application/json" } }
  );

  const googleFormId  = createRes.data.formId;
  const googleFormUrl = createRes.data.responderUri;

  // 2. Build batchUpdate requests (Items & Description)
  const requests = [];

  const itemRequests = (fields ?? [])
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((field, index) => ({
      createItem: {
        item:     mapFieldToGoogleItem(field),
        location: { index },
      },
    }));

  requests.push(...itemRequests);

  if (description?.trim()) {
    requests.push({
      updateFormInfo: {
        info:       { description: description.trim() },
        updateMask: "description",
      },
    });
  }

  // Execute batch update
  if (requests.length) {
    try {
      await axios.post(
        `https://forms.googleapis.com/v1/forms/${googleFormId}:batchUpdate`,
        { requests },
        { headers: { ...authHeader, "Content-Type": "application/json" } }
      );
    } catch (error) {
      console.error("Google batchUpdate failed:", JSON.stringify(error.response?.data, null, 2));
      throw new Error("Google Forms batchUpdate failed");
    }
  }

  const googleFieldMap = {};
  try {
    const { data: updatedGoogleForm } = await axios.get(
      `https://forms.googleapis.com/v1/forms/${googleFormId}`,
      { headers: authHeader }
    );

    updatedGoogleForm.items?.forEach(item => {
      if (item.questionItem) {
        const questionId = item.questionItem.question.questionId;
        const title = item.title;
        
        // Find the matching field in your original payload
        const matchedLocalField = fields.find(f => f.label === title);
        
        if (matchedLocalField) {
          googleFieldMap[questionId] = matchedLocalField.fieldId;
        }
      }
    });
  } catch (error) {
    console.error("Failed to fetch updated Google Form for mapping:", error.message);
    // Don't throw here, the form will be created, responses can be seen manually as well
  }

  // -----------------------------------------------------------------------
  // 3. THE MAGIC: Create a Pub/Sub Watch for immediate Webhooks
  // -----------------------------------------------------------------------
  try {
    await axios.post(
      `https://forms.googleapis.com/v1/forms/${googleFormId}/watches`,
      {
        watch: {
          target: {
            topic: {
              // Replace with your actual GCP Project ID and Topic Name
              topicName: "projects/event-aggregator-486319/topics/forms-response-topic"
            }
          },
          eventType: "RESPONSES" // Tells Google to trigger on form submissions
        }
      },
      { headers: { ...authHeader, "Content-Type": "application/json" } }
    );
    console.log(`Successfully attached webhook watch to form ${googleFormId}`);
  } catch (error) {
    // We don't throw here because the form was successfully created, 
    // but we log that the webhook attachment failed.
    console.error("Failed to attach Pub/Sub Watch:", JSON.stringify(error.response?.data, null, 2));
  }

  return { googleFormId, googleFormUrl, googleFieldMap };
}
