// controllers/googleIntegration.controller.js
import crypto from 'crypto';
import { exchangeCodeForToken, refreshAccessToken } from '../services/google/oauth.service.js';
import { PlatformConnection } from '../models/platformConnectionModel.js';
import { PlatformAccount } from '../models/platformAccountModel.js';
import {
  getChannels,
  getChannelVideos,
  getVideoComments,
  getChannelAnalytics,
  getVideoAnalytics,
} from '../services/google/youtube.service.js';
import { decrypt } from '../utils/crypto.js';

/* -------------------------------------------------------
   HELPERS
------------------------------------------------------- */

/**
 * Retrieve a valid (auto-refreshed) access token for the user.
 */
async function getUserToken(userId) {
  const connection = await PlatformConnection.findOne({
    userId,
    platform: 'google',
    status: 'active',
  });

  if (!connection) throw new Error('Google account not connected');

  // Auto-refresh if expired (or within 5-minute buffer)
  const bufferMs = 5 * 60 * 1000;
  if (connection.tokenExpiry && connection.tokenExpiry.getTime() - Date.now() < bufferMs) {
    if (!connection.refreshToken) throw new Error('No refresh token available — re-authentication required');
    return await refreshAccessToken(connection);
  }

  return decrypt(connection.userAccessToken);
}

/* -------------------------------------------------------
   OAUTH FLOW
------------------------------------------------------- */

export const startGoogleOAuth = (req, res) => {
  console.log('Starting Google OAuth Flow');

  const state = crypto.randomBytes(16).toString('hex');

  res.cookie('g_oauth_state', state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: false, // set to true in production
    path: '/',
  });

  req.session.g_oauth_userId = req.user._id;

  const scopes = [
    'https://www.googleapis.com/auth/youtube.readonly',
    'https://www.googleapis.com/auth/yt-analytics.readonly',
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/youtube.force-ssl'
  ].join(' ');

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: process.env.GOOGLE_REDIRECT_URI,
    scope: scopes,
    state,
    access_type: 'offline',   // required to get refresh_token
    prompt: 'consent',        // force consent so refresh_token is always returned
  });

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
};

export const googleCallback = async (req, res) => {
  const { code, state } = req.query;
  const storedState = req.cookies.g_oauth_state;
  const userId = req.session.g_oauth_userId;
  console.log('Received OAuth callback with code:', code, 'and state:', state);
  console.log('UserId:', userId);

  console.log('Google OAuth callback — code received:', !!code, '| state match:', state === storedState);

  if (!state || state !== storedState) {
    return res.status(400).json({ error: 'Invalid OAuth state' });
  }

  if (!userId) {
    return res.status(401).json({ error: 'Session expired — please try connecting again' });
  }

  try {
    await exchangeCodeForToken(code, userId);
    res.redirect(`${process.env.FRONTEND_URL}/integrations?success=true&platform=google`);
  } catch (err) {
    console.error('Google OAuth callback error:', err?.response?.data || err.message);
    res.redirect(`${process.env.FRONTEND_URL}/integrations?error=true&platform=google`);
  }
};

/* -------------------------------------------------------
   CONNECTION STATUS
------------------------------------------------------- */

export const getGoogleStatus = async (req, res) => {
  try {
    const connection = await PlatformConnection.findOne({
      userId: req.user.id,
      platform: 'google',
    });

    if (!connection || connection.status !== 'active') {
      return res.json({ connected: false, account: null });
    }

    const account = await PlatformAccount.findOne({
      userId: req.user.id,
      platform: 'google',
      status: 'active',
    }).select('platformAccountId accountName profilePicture');

    return res.json({ connected: true, account: account || null });
  } catch (error) {
    console.error('Google Status Error:', error);
    res.status(500).json({ message: 'Failed to fetch Google connection status' });
  }
};

/* -------------------------------------------------------
   DISCONNECT
------------------------------------------------------- */

export const disconnectGoogle = async (req, res) => {
  try {
    const connection = await PlatformConnection.findOne({
      userId: req.user.id,
      platform: 'google',
    });

    if (!connection) {
      return res.status(404).json({ message: 'No Google account connected' });
    }

    connection.status = 'suspended';
    await connection.save();

    await PlatformAccount.updateMany(
      { userId: req.user.id, platform: 'google' },
      { status: 'revoked' }
    );

    return res.json({ success: true });
  } catch (error) {
    console.error('Google Disconnect Error:', error);
    res.status(500).json({ message: 'Failed to disconnect Google account' });
  }
};

/* -------------------------------------------------------
   YOUTUBE DATA
------------------------------------------------------- */

export const getYouTubeChannels = async (req, res) => {
  try {
    const token = await getUserToken(req.user.id);
    const channels = await getChannels(token);
    res.json(channels);
  } catch (error) {
    console.error('Get Channels Error:', error?.response?.data || error.message);
    res.status(500).json({ message: error.message });
  }
};

export const getYouTubeVideos = async (req, res) => {
  try {
    const { channelId } = req.params;
    const { pageToken, maxResults } = req.query;

    const token = await getUserToken(req.user.id);
    const data = await getChannelVideos(token, channelId, pageToken, maxResults ? parseInt(maxResults) : 25);

    res.json(data);
  } catch (error) {
    console.error('Get Videos Error:', error?.response?.data || error.message);
    res.status(500).json({ message: error.message });
  }
};

export const getYouTubeComments = async (req, res) => {
  try {
    const { videoId } = req.params;
    const { pageToken, maxResults } = req.query;

    const token = await getUserToken(req.user.id);
    const data = await getVideoComments(token, videoId, pageToken, maxResults ? parseInt(maxResults) : 50);

    res.json(data);
  } catch (error) {
    console.error('Get Comments Error:', error?.response?.data || error.message);
    res.status(500).json({ message: error.message });
  }
};

/* -------------------------------------------------------
   YOUTUBE ANALYTICS
------------------------------------------------------- */

export const getChannelAnalyticsController = async (req, res) => {
  try {
    const { startDate, endDate, dimensions } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({ message: 'startDate and endDate are required (YYYY-MM-DD)' });
    }

    const token = await getUserToken(req.user.id);
    const data = await getChannelAnalytics(token, startDate, endDate, dimensions || 'day');

    res.json(data);
  } catch (error) {
    console.error('Channel Analytics Error:', error?.response?.data || error.message);
    res.status(500).json({ message: error.message });
  }
};

export const getVideoAnalyticsController = async (req, res) => {
  try {
    const { startDate, endDate, maxResults } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({ message: 'startDate and endDate are required (YYYY-MM-DD)' });
    }

    const token = await getUserToken(req.user.id);
    const data = await getVideoAnalytics(token, startDate, endDate, maxResults ? parseInt(maxResults) : 10);

    res.json(data);
  } catch (error) {
    console.error('Video Analytics Error:', error?.response?.data || error.message);
    res.status(500).json({ message: error.message });
  }
};