import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import axios from 'axios';

/**
 * Generate secure OAuth state
 * Prevents CSRF attacks
 */
export const generateState = (userId, platform) => {
  return jwt.sign(
    { userId, platform },
    process.env.JWT_SECRET,
    { expiresIn: '10m' }
  );
};


/* =========================================================
   FACEBOOK AUTH URL
========================================================= */

export const getFacebookAuthUrl = (state) => {
  const params = new URLSearchParams({
    client_id: process.env.META_APP_ID,
    redirect_uri: process.env.META_REDIRECT_URI,
    state,
    // Change 'scopes' to 'scope' and ensure it's a comma-separated string
    scope: [
      'pages_show_list',
      'pages_read_engagement',
      'pages_read_user_content',
      'leads_retrieval',
      'pages_manage_ads', 
      'business_management',
      'read_insights',
      'pages_manage_engagement',
      'pages_manage_metadata',
      'ads_management'
    ].join(','),
    response_type: 'code'
  });

  return `https://www.facebook.com/v25.0/dialog/oauth?${params.toString()}`;
};


/* =========================================================
   INSTAGRAM AUTH URL
========================================================= */
export const getInstagramAuthUrl = (state) => {

  const newScopes = [
    'instagram_basic',
    'instagram_content_publish',
    'instagram_manage_contents',
    'instagram_manage_comments',
    'instagram_manage_insights',
    'instagram_manage_messages',
    'instagram_content_publish',
    'pages_show_list',
    'pages_read_engagement',
    'pages_manage_metadata'
  ].join(',');

  const params = new URLSearchParams({
    client_id: process.env.META_APP_ID,
    redirect_uri: process.env.META_REDIRECT_URI,
    state,
    response_type: 'code',
    scope: newScopes
  });

  return `https://www.facebook.com/v25.0/dialog/oauth?${params.toString()}`;
};


/* =========================================================
   REVOKE TOKEN (Facebook + Instagram via Graph API)
========================================================= */

export const revokeToken = async (token) => {
  try {
    await axios.delete(
      `https://graph.facebook.com/me/permissions`,
      {
        params: { access_token: token }
      }
    );
  } catch (error) {
    console.error('Meta revoke token failed:', error.response?.data || error.message);
    throw error;
  }
};