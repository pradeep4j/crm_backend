import axios from "axios";
import * as metaOAuth from "../../services/metaOAuth.service.js";
import * as cryptoUtil from "../../utils/crypto.js";
import { PlatformConnection } from "../../models/platformConnectionModel.js";
import { PlatformAccount } from "../../models/platformAccountModel.js";

const FB_GRAPH_URL = "https://graph.facebook.com/v25.0";

/* =========================================================
   UTILITIES
========================================================= */

async function getUserAccessToken(userId) {
  const connection = await PlatformConnection.findOne({
    userId,
    platform: "facebook",
  });

  if (!connection) throw new Error("Facebook not connected");

  return cryptoUtil.decrypt(connection.userAccessToken);
}

export async function getStoredPageToken(userId, pageId) {
  const account = await PlatformAccount.findOne({
    userId,
    platform: "facebook",
    platformAccountId: pageId,
  });

  if (!account) throw new Error("Page not found");

  return cryptoUtil.decrypt(account.accessToken);
}

/* =========================================================
   FACEBOOK CONNECTION
========================================================= */

export const getFacebookStatus = async (req, res) => {
  try {
    const connection = await PlatformConnection.findOne({
      userId: req.user.id,
      platform: "facebook",
    });

    if (!connection) {
      return res.json({ connected: false });
    }

    return res.json({
      connected: true,
      status: connection.status,
      tokenExpiry: connection.tokenExpiry || null,
    });
  } catch (error) {
    console.error("Facebook Status Error:", error);
    res.status(500).json({ message: "Failed to fetch Facebook status" });
  }
};

export const getFacebookAuthUrl = async (req, res) => {
  try {
    const state = metaOAuth.generateState(req.user.id, "facebook");
    const url = metaOAuth.getFacebookAuthUrl(state);

    return res.json({ url });
  } catch (error) {
    console.error("Facebook Auth URL Error:", error);
    return res.status(500).json({ message: "Failed to generate Facebook auth URL" });
  }
};

export const disconnectFacebook = async (req, res) => {
  try {
    const connection = await PlatformConnection.findOne({
      userId: req.user.id,
      platform: "facebook",
    });

    if (!connection) {
      return res.status(404).json({ message: "Not connected" });
    }

    await PlatformAccount.deleteMany({
      userId: req.user.id,
      platform: { $in: ["facebook", "instagram"] },
    });

    await PlatformConnection.deleteOne({ _id: connection._id });

    res.json({ success: true });
  } catch (error) {
    console.error("Disconnect Error:", error);
    res.status(500).json({ message: "Failed to disconnect Facebook" });
  }
};

/* =========================================================
   FACEBOOK PAGES
========================================================= */

export const getFacebookPages = async (req, res) => {
  try {
    const userToken = await getUserAccessToken(req.user._id);

    const response = await axios.get(`${FB_GRAPH_URL}/me/accounts`, {
      params: {
        access_token: userToken,
        fields: "id,name,category,picture,fan_count,followers_count",
      },
    });

    res.status(200).json({ pages: response.data.data });
  } catch (error) {
    res.status(500).json({
      message: "Failed to fetch FB pages",
      details: error.response?.data,
    });
  }
};

/* =========================================================
   PAGE ANALYTICS
========================================================= */

export const getPageAnalytics = async (req, res) => {
  const { pageId } = req.params;

  const metrics = ["page_total_media_view_unique"].join(",");

  try {
    const pageToken = await getStoredPageToken(req.user._id, pageId);

    const today = new Date();
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(today.getDate() - 7);

    const response = await axios.get(`${FB_GRAPH_URL}/${pageId}/insights`, {
      params: {
        metric: metrics,
        period: "day",
        since: Math.floor(sevenDaysAgo.getTime() / 1000),
        until: Math.floor(today.getTime() / 1000),
        access_token: pageToken,
      },
    });

    res.status(200).json({ insights: response.data.data });
  } catch (error) {
    res.status(500).json({
      message: "Error fetching analytics",
      error: error.response?.data,
    });
  }
};

/* =========================================================
   FACEBOOK LEADS
========================================================= */

export const getPageLeads = async (req, res) => {
  const { pageId } = req.params;

  try {
    const pageToken = await getStoredPageToken(req.user._id, pageId);

    const formsRes = await axios.get(`${FB_GRAPH_URL}/${pageId}/leadgen_forms`, {
      params: { access_token: pageToken },
    });

    const allLeads = [];

    for (const form of formsRes.data.data) {
      const leadsRes = await axios.get(`${FB_GRAPH_URL}/${form.id}/leads`, {
        params: { access_token: pageToken },
      });

      allLeads.push(...leadsRes.data.data);
    }

    res.status(200).json({ leads: allLeads });
  } catch (error) {
    res.status(500).json({
      message: "Error fetching leads",
      error: error.response?.data,
    });
  }
};

/* =========================================================
   PAGE POSTS
========================================================= */

export const getPagePosts = async (req, res) => {
  const { pageId } = req.params;
  const { limit = 10, after, before } = req.query;

  try {
    const pageToken = await getStoredPageToken(req.user._id, pageId);

    const params = {
      fields: [
        "id",
        "message",
        "story",
        "full_picture",
        "permalink_url",
        "created_time",
        "attachments{type,title,description,media_type,url}",
      ].join(","),
      limit: Math.min(Number(limit), 100),
      access_token: pageToken,
    };

    if (after) params.after = after;
    if (before) params.before = before;

    const response = await axios.get(`${FB_GRAPH_URL}/${pageId}/posts`, {
      params,
    });

    return res.status(200).json({
      posts: response.data.data,
      paging: response.data.paging ?? null,
    });
  } catch (error) {
    return res.status(500).json({
      message: "Error fetching page posts",
      error: error.response?.data ?? error.message,
    });
  }
};

/* =========================================================
   POST INSIGHTS
========================================================= */

export const getPostInsights = async (req, res) => {
  const { pageId, postId } = req.params;

  const defaultMetrics = [
    "post_media_view",
    "post_reactions_by_type_total",
    "post_clicks_by_type",
  ];

  const metrics = req.query.metrics
    ? req.query.metrics.split(",").map((m) => m.trim())
    : defaultMetrics;

  try {
    const pageToken = await getStoredPageToken(req.user._id, pageId);

    const fullPostId = postId.includes("_") ? postId : `${pageId}_${postId}`;

    const response = await axios.get(`${FB_GRAPH_URL}/${fullPostId}/insights`, {
      params: {
        metric: metrics.join(","),
        access_token: pageToken,
      },
    });

    const postMeta = await axios.get(`${FB_GRAPH_URL}/${fullPostId}`, {
      params: {
        fields: "id,message,story,full_picture,created_time,permalink_url",
        access_token: pageToken,
      },
    });

    return res.status(200).json({
      post: postMeta.data,
      insights: response.data.data,
    });
  } catch (error) {
    return res.status(500).json({
      message: "Error fetching post insights",
      error: error.response?.data ?? error.message,
    });
  }
};

/* =========================================================
   COMMENTS
========================================================= */

export const getPostComments = async (req, res) => {
  const { pageId, postId } = req.params;

  try {
    const pageToken = await getStoredPageToken(req.user._id, pageId);

    const fullPostId = postId.includes("_") ? postId : `${pageId}_${postId}`;

    const response = await axios.get(`${FB_GRAPH_URL}/${fullPostId}/comments`, {
      params: {
        fields:
          "id,message,created_time,from,like_count,user_likes,comment_count,comments{id,message,created_time,from}",
        summary: true,
        access_token: pageToken,
      },
    });

    return res.status(200).json(response.data);
  } catch (error) {
    return res.status(500).json({
      message: "Error fetching post comments",
      error: error.response?.data ?? error.message,
    });
  }
};

export const replyToComment = async (req, res) => {
  const { pageId, commentId } = req.params;
  const { message } = req.body;

  if (!message) {
    return res.status(400).json({ message: "Message required" });
  }

  try {
    const pageToken = await getStoredPageToken(req.user._id, pageId);

    const response = await axios.post(
      `${FB_GRAPH_URL}/${commentId}/comments`,
      { message },
      { params: { access_token: pageToken } }
    );

    return res.status(200).json({
      message: "Reply posted",
      data: response.data,
    });
  } catch (error) {
    return res.status(500).json({
      message: "Error replying",
      error: error.response?.data ?? error.message,
    });
  }
};

export const likeComment = async (req, res) => {
  const { pageId, commentId } = req.params;

  try {
    const pageToken = await getStoredPageToken(req.user._id, pageId);

    const response = await axios.post(
      `${FB_GRAPH_URL}/${commentId}/likes`,
      {},
      { params: { access_token: pageToken } }
    );

    return res.status(200).json({ success: true, data: response.data });
  } catch (error) {
    return res.status(500).json({
      error: error.response?.data ?? error.message,
    });
  }
};

export const unlikeComment = async (req, res) => {
  const { pageId, commentId } = req.params;

  try {
    const pageToken = await getStoredPageToken(req.user._id, pageId);

    const response = await axios.delete(`${FB_GRAPH_URL}/${commentId}/likes`, {
      params: { access_token: pageToken },
    });

    return res.status(200).json({ success: true, data: response.data });
  } catch (error) {
    return res.status(500).json({
      error: error.response?.data ?? error.message,
    });
  }
};

export const editComment = async (req, res) => {
  const { pageId, commentId } = req.params;
  const { message } = req.body;

  if (!message) {
    return res.status(400).json({ message: "Message required" });
  }

  try {
    const pageToken = await getStoredPageToken(req.user._id, pageId);

    const response = await axios.post(
      `${FB_GRAPH_URL}/${commentId}`,
      { message },
      { params: { access_token: pageToken } }
    );

    return res.status(200).json({ success: true, data: response.data });
  } catch (error) {
    return res.status(500).json({
      error: error.response?.data ?? error.message,
    });
  }
};

export const deleteComment = async (req, res) => {
  const { pageId, commentId } = req.params;

  try {
    const pageToken = await getStoredPageToken(req.user._id, pageId);

    const response = await axios.delete(`${FB_GRAPH_URL}/${commentId}`, {
      params: { access_token: pageToken },
    });

    return res.status(200).json({ success: true, data: response.data });
  } catch (error) {
    return res.status(500).json({
      error: error.response?.data ?? error.message,
    });
  }
};