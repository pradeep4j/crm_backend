// services/google/oauth.service.js
import axios from 'axios';
import { PlatformConnection } from '../../models/platformConnectionModel.js';
import { PlatformAccount } from '../../models/platformAccountModel.js';
import { encrypt } from '../../utils/crypto.js';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const YOUTUBE_CHANNELS_URL = 'https://www.googleapis.com/youtube/v3/channels';

/**
 * Exchange authorization code for Google access + refresh tokens.
 * Stores/updates PlatformConnection and PlatformAccount.
 */
export async function exchangeCodeForToken(code, userId) {
  // 1. Exchange code for tokens
  const { data: tokenData } = await axios.post(GOOGLE_TOKEN_URL, {
    code,
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: process.env.GOOGLE_REDIRECT_URI,
    grant_type: 'authorization_code',
  });

  const { access_token, refresh_token, expires_in } = tokenData;

  // 2. Fetch basic Google profile
  const { data: userInfo } = await axios.get(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${access_token}` },
  });

  // 3. Fetch YouTube channel info
  const { data: channelData } = await axios.get(YOUTUBE_CHANNELS_URL, {
    headers: { Authorization: `Bearer ${access_token}` },
    params: { part: 'snippet,statistics', mine: true },
  });

  const channel = channelData.items?.[0] || null;
  const channelId = channel?.id || null;
  const channelTitle = channel?.snippet?.title || userInfo.name || 'YouTube Channel';
  const channelThumbnail = channel?.snippet?.thumbnails?.default?.url || userInfo.picture || null;

  const tokenExpiry = new Date(Date.now() + expires_in * 1000);

  // 4. Upsert PlatformConnection
  await PlatformConnection.findOneAndUpdate(
    { userId, platform: 'google' },
    {
      userId,
      platform: 'google',
      userAccessToken: encrypt(access_token),
      refreshToken: refresh_token ? encrypt(refresh_token) : undefined,
      tokenExpiry,
      status: 'active',
    },
    { upsert: true, new: true }
  );

  // 5. Upsert PlatformAccount
  await PlatformAccount.findOneAndUpdate(
    { userId, platform: 'google', platformAccountId: channelId || userInfo.sub },
    {
      userId,
      platform: 'google',
      platformAccountId: channelId || userInfo.sub,
      accountName: channelTitle,
      profilePicture: channelThumbnail,
      status: 'active',
    },
    { upsert: true, new: true }
  );

  return { channelId, channelTitle };
}

/**
 * Use the stored refresh token to get a new access token.
 * Updates the connection record in-place.
 */
export async function refreshAccessToken(connection) {
  const { decrypt } = await import('../../utils/crypto.js');
  const refreshToken = decrypt(connection.refreshToken);

  const { data } = await axios.post(GOOGLE_TOKEN_URL, {
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const { access_token, expires_in } = data;

  connection.userAccessToken = encrypt(access_token);
  connection.tokenExpiry = new Date(Date.now() + expires_in * 1000);
  await connection.save();

  return access_token;
}