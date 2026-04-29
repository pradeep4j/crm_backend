import jwt from "jsonwebtoken";
import * as cryptoUtil from "../../utils/crypto.js";
import { PlatformConnection } from "../../models/platformConnectionModel.js";
import { PlatformAccount } from "../../models/platformAccountModel.js";
import { FanProfile } from "../../models/fanProfile.js";
import * as metaOAuth from "../../services/metaOAuth.service.js";
import {
  fetchIGMedia,
  fetchIGComments,
  replyToIGComment,
  deleteIGComment,
  hideIGComment,
  fetchIGConversations,
  fetchIGConversation,
  sendIGMessage,
  fetchIGInsights,
  fetchIGMediaInsights,
} from "../../services/instagram/instagram.service.js";
import { getStoredPageToken } from "./facebook.controller.js";

/* =========================================================
   UTILITIES
========================================================= */

/**
 * Resolves and decrypts the stored access token for an IG Business Account.
 * accessToken in PlatformAccount is { encrypted, iv, authTag } — same shape
 * as PlatformConnection.userAccessToken. Passed directly to cryptoUtil.decrypt().
 */
async function getStoredIGToken(userId, igAccountId) {
  const account = await PlatformAccount.findOne({
    userId,
    platform: "instagram",
    platformAccountId: igAccountId,
  });

  if (!account) throw new Error("Instagram account not found");

  return cryptoUtil.decrypt(account.accessToken);
}

/* =========================================================
   CONNECTION
========================================================= */

// GET /instagram/status
export const getInstagramStatus = async (req, res) => {
  try {
    const connection = await PlatformConnection.findOne({
      userId: req.user._id,
      platform: "instagram",
    });

    return res.json({
      connected: !!(connection && connection.status === "active"),
      status: connection?.status || "disconnected",
      tokenExpiry: connection?.tokenExpiry || null,
    });
  } catch (error) {
    console.error("getInstagramStatus Error:", error);
    return res.status(500).json({ message: "Failed to fetch Instagram status" });
  }
};

// GET /instagram/auth-url
// Delegates to metaOAuth.service — mirrors getFacebookAuthUrl exactly
export const getInstagramAuthUrl = async (req, res) => {
  try {
    const state = metaOAuth.generateState(req.user._id, "instagram");
    const url = metaOAuth.getInstagramAuthUrl(state);

    return res.json({ url });
  } catch (error) {
    console.error("getInstagramAuthUrl Error:", error);
    return res.status(500).json({ message: "Failed to generate Instagram auth URL" });
  }
};

// POST /instagram/disconnect
// Hard-delete accounts + connection — mirrors disconnectFacebook
export const disconnectInstagram = async (req, res) => {
  try {
    const connection = await PlatformConnection.findOne({
      userId: req.user._id,
      platform: "instagram",
    });

    if (!connection) {
      return res.status(404).json({ message: "Not connected" });
    }

    await PlatformAccount.deleteMany({
      userId: req.user._id,
      platform: "instagram",
    });

    await PlatformConnection.deleteOne({ _id: connection._id });

    return res.json({ success: true });
  } catch (error) {
    console.error("disconnectInstagram Error:", error);
    return res.status(500).json({ message: "Failed to disconnect Instagram" });
  }
};

/* =========================================================
   ACCOUNTS
========================================================= */

// GET /instagram/accounts
export const getInstagramAccounts = async (req, res) => {
  try {
    const accounts = await PlatformAccount.find({
      userId: req.user._id,
      platform: "instagram",
      status: "active",
    }).select("-accessToken"); // never send encrypted token to client

    return res.json({ accounts });
  } catch (error) {
    console.error("getInstagramAccounts Error:", error);
    return res.status(500).json({ message: "Failed to fetch Instagram accounts" });
  }
};

/* =========================================================
   MEDIA
========================================================= */

// GET /instagram/accounts/:accountId/media
export const getInstagramMedia = async (req, res) => {
  const { accountId } = req.params;
  const limit = Math.min(parseInt(req.query.limit) || 20, 100);

  try {
    const token = await getStoredIGToken(req.user._id, accountId);
    const media = await fetchIGMedia(accountId, token, limit);

    return res.status(200).json({ media });
  } catch (error) {
    console.error("getInstagramMedia Error:", error.response?.data || error);
    return res.status(500).json({
      message: "Failed to fetch Instagram media",
      error: error.response?.data ?? error.message,
    });
  }
};

// GET /instagram/accounts/:accountId/media/:mediaId/insights
export const getMediaInsights = async (req, res) => {
  const { accountId, mediaId } = req.params;

  try {
    const token = await getStoredIGToken(req.user._id, accountId);
    const insights = await fetchIGMediaInsights(mediaId, token);

    return res.status(200).json({ insights });
  } catch (error) {
    console.error("getMediaInsights Error:", error.response?.data || error);
    return res.status(500).json({
      message: "Failed to fetch media insights",
      error: error.response?.data ?? error.message,
    });
  }
};

/* =========================================================
   COMMENTS
========================================================= */

// GET /instagram/accounts/:accountId/media/:mediaId/comments
export const getMediaComments = async (req, res) => {
  const { accountId, mediaId } = req.params;

  try {
    const token = await getStoredIGToken(req.user._id, accountId);
    const comments = await fetchIGComments(mediaId, token);

    return res.status(200).json({ comments });
  } catch (error) {
    console.error("getMediaComments Error:", error.response?.data || error);
    return res.status(500).json({
      message: "Failed to fetch comments",
      error: error.response?.data ?? error.message,
    });
  }
};

// POST /instagram/accounts/:accountId/media/:mediaId/comments/:commentId/reply
export const replyToComment = async (req, res) => {
  const { accountId, mediaId, commentId } = req.params;
  const { message } = req.body;

  if (!message?.trim()) {
    return res.status(400).json({ message: "Reply message is required" });
  }

  try {
    const token = await getStoredIGToken(req.user._id, accountId);
    const result = await replyToIGComment(mediaId, commentId, message, token);

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error("replyToComment Error:", error.response?.data || error);
    return res.status(500).json({
      message: "Failed to reply to comment",
      error: error.response?.data ?? error.message,
    });
  }
};

// DELETE /instagram/accounts/:accountId/comments/:commentId
export const removeComment = async (req, res) => {
  const { accountId, commentId } = req.params;

  try {
    const token = await getStoredIGToken(req.user._id, accountId);
    const result = await deleteIGComment(commentId, token);

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error("removeComment Error:", error.response?.data || error);
    return res.status(500).json({
      message: "Failed to delete comment",
      error: error.response?.data ?? error.message,
    });
  }
};

// POST /instagram/accounts/:accountId/comments/:commentId/hide
// body: { hide: true | false }
export const toggleHideComment = async (req, res) => {
  const { accountId, commentId } = req.params;
  const { hide } = req.body;

  if (typeof hide !== "boolean") {
    return res.status(400).json({ message: "'hide' must be a boolean" });
  }

  try {
    const token = await getStoredIGToken(req.user._id, accountId);
    const result = await hideIGComment(commentId, hide, token);

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error("toggleHideComment Error:", error.response?.data || error);
    return res.status(500).json({
      message: "Failed to update comment visibility",
      error: error.response?.data ?? error.message,
    });
  }
};

/* =========================================================
   DMs / CONVERSATIONS
========================================================= */

// GET /instagram/accounts/:accountId/conversations
export const getConversations = async (req, res) => {
  const { accountId } = req.params;
  const limit = Math.min(parseInt(req.query.limit) || 20, 100);

  try {
    const account = await PlatformAccount.findOne({
        userId: req.user._id,
        platform: "facebook",
    });
    console.log("account", account);
    const token = cryptoUtil.decrypt(account.accessToken);
    const conversations = await fetchIGConversations(accountId, token, limit);

    return res.status(200).json({ conversations });
  } catch (error) {
    console.error("getConversations Error:", error.response?.data || error);
    return res.status(500).json({
      message: "Failed to fetch conversations",
      error: error.response?.data ?? error.message,
    });
  }
};

// GET /instagram/accounts/:accountId/conversations/:conversationId
export const getConversation = async (req, res) => {
  const { accountId, conversationId } = req.params;

  try {
    const token = await getStoredIGToken(req.user._id, accountId);
    const conversation = await fetchIGConversation(conversationId, token);

    return res.status(200).json({ conversation });
  } catch (error) {
    console.error("getConversation Error:", error.response?.data || error);
    return res.status(500).json({
      message: "Failed to fetch conversation",
      error: error.response?.data ?? error.message,
    });
  }
};

// POST /instagram/accounts/:accountId/conversations/:conversationId/reply
// body: { recipientIgsid, message }
export const replyToDM = async (req, res) => {
  const { accountId } = req.params;
  const { recipientIgsid, message } = req.body;

  if (!recipientIgsid || !message?.trim()) {
    return res.status(400).json({ message: "recipientIgsid and message are required" });
  }

  try {
    const token = await getStoredIGToken(req.user._id, accountId);
    const result = await sendIGMessage(accountId, recipientIgsid, message, token);

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error("replyToDM Error:", error.response?.data || error);
    return res.status(500).json({
      message: "Failed to send message",
      error: error.response?.data ?? error.message,
    });
  }
};

/* =========================================================
   INSIGHTS
========================================================= */

// GET /instagram/accounts/:accountId/insights
// query: { period: 'day' | 'week' | 'month' }
export const getAccountInsights = async (req, res) => {
  const { accountId } = req.params;
  const period = req.query.period || "day";

  try {
    const token = await getStoredIGToken(req.user._id, accountId);
    const insights = await fetchIGInsights(accountId, token, period);

    return res.status(200).json({ insights });
  } catch (error) {
    console.error("getAccountInsights Error:", error.response?.data || error);
    return res.status(500).json({
      message: "Failed to fetch account insights",
      error: error.response?.data ?? error.message,
    });
  }
};

/* =========================================================
   LEADS  (FanProfile — no separate Lead model in this codebase)
========================================================= */

/**
 * POST /instagram/accounts/:accountId/leads
 *
 * Converts a comment or DM into a FanProfile CRM entry.
 * organizerId = req.user._id (the authenticated organizer).
 *
 * body: {
 *   sourceType : 'comment' | 'dm'
 *   sourceId   : string   — commentId or conversationId from Meta
 *   igUsername : string   — Instagram @username of the interacting person
 *   displayName: string?  — optional full name
 *   note       : string?  — optional first note
 * }
 */
export const convertToLead = async (req, res) => {
  const { accountId } = req.params;
  const { sourceType, sourceId, igUsername, displayName, note } = req.body;

  if (!sourceType || !sourceId || !igUsername) {
    return res.status(400).json({
      message: "sourceType, sourceId, and igUsername are required",
    });
  }

  try {
    // Deduplicate: one FanProfile per Meta interaction
    const existing = await FanProfile.findOne({
      organizerId: req.user._id,
      "customFields.igSourceId": sourceId,
      deletedAt: null,
    });

    if (existing) {
      return res.status(409).json({
        message: "A lead already exists for this interaction",
        lead: existing,
      });
    }

    const fan = await FanProfile.create({
      organizerId: req.user._id,
      displayName: displayName || igUsername,
      source: "manual",      // FanProfile enum; extend to 'instagram' if you add it
      status: "new_lead",
      tags: ["instagram", sourceType],
      notes: note ? [{ content: note }] : [],
      customFields: new Map([
        ["igUsername",   igUsername],
        ["igAccountId",  accountId],
        ["igSourceType", sourceType],   // 'comment' | 'dm'
        ["igSourceId",   sourceId],
      ]),
    });

    return res.status(201).json({ lead: fan });
  } catch (error) {
    console.error("convertToLead Error:", error);
    return res.status(500).json({ message: "Failed to create lead" });
  }
};

/**
 * GET /instagram/accounts/:accountId/leads
 *
 * Returns all FanProfile leads sourced from this IG Business Account.
 */
export const getInstagramLeads = async (req, res) => {
  const { accountId } = req.params;

  try {
    const leads = await FanProfile.find({
      organizerId: req.user._id,
      "customFields.igAccountId": accountId,
      deletedAt: null,
    }).sort({ createdAt: -1 });

    return res.status(200).json({ leads });
  } catch (error) {
    console.error("getInstagramLeads Error:", error);
    return res.status(500).json({ message: "Failed to fetch leads" });
  }
};