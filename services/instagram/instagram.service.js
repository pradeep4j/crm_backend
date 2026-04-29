import axios from 'axios';

const BASE_URL = 'https://graph.facebook.com/v25.0';

/**
 * Fetch all Instagram Business Accounts linked to the user's FB Pages.
 * Returns an array of { igBusinessId, username, profilePicture, followersCount, pageAccessToken }
 */
export const fetchIGAccounts = async (userAccessToken) => {
  const pagesRes = await axios.get(`${BASE_URL}/me/accounts`, {
    params: {
      access_token: userAccessToken,
      fields: 'id,name,access_token,instagram_business_account',
    },
  });

  const accounts = [];

  for (const page of pagesRes.data.data) {
    if (!page.instagram_business_account) continue;

    const igId = page.instagram_business_account.id;

    const detailsRes = await axios.get(`${BASE_URL}/${igId}`, {
      params: {
        fields: 'id,username,profile_picture_url,followers_count',
        access_token: page.access_token,
      },
    });

    accounts.push({
      igBusinessId: igId,
      username: detailsRes.data.username,
      profilePicture: detailsRes.data.profile_picture_url,
      followersCount: detailsRes.data.followers_count,
      pageAccessToken: page.access_token, // Page token is used for IG Graph API calls
    });
  }

  return accounts;
};

/**
 * Fetch recent media posts for an IG Business Account.
 */
export const fetchIGMedia = async (igBusinessId, accessToken, limit = 20) => {
  const res = await axios.get(`${BASE_URL}/${igBusinessId}/media`, {
    params: {
      fields: 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count',
      limit,
      access_token: accessToken,
    },
  });
  return res.data.data;
};

/**
 * Fetch comments on a specific media post.
 */
export const fetchIGComments = async (mediaId, accessToken) => {
  const res = await axios.get(`${BASE_URL}/${mediaId}/comments`, {
    params: {
      fields: 'id,text,username,timestamp,replies{id,text,username,timestamp}',
      access_token: accessToken,
    },
  });
  return res.data.data;
};

/**
 * Reply to a comment on a media post.
 */
export const replyToIGComment = async (mediaId, commentId, message, accessToken) => {
  const res = await axios.post(`${BASE_URL}/${mediaId}/comments`, null, {
    params: {
      message,
      reply_to_id: commentId,
      access_token: accessToken,
    },
  });
  return res.data;
};

/**
 * Delete a comment.
 */
export const deleteIGComment = async (commentId, accessToken) => {
  const res = await axios.delete(`${BASE_URL}/${commentId}`, {
    params: { access_token: accessToken },
  });
  return res.data;
};

/**
 * Hide or unhide a comment.
 */
export const hideIGComment = async (commentId, hide, accessToken) => {
  const res = await axios.post(`${BASE_URL}/${commentId}`, null, {
    params: {
      hide: hide,
      access_token: accessToken,
    },
  });
  return res.data;
};

/**
 * Fetch DM conversations (Instagram Messaging).
 * Requires instagram_manage_messages permission.
 */
export const fetchIGConversations = async (igBusinessId, accessToken, limit = 20) => {
  const res = await axios.get(`${BASE_URL}/${igBusinessId}/conversations`, {
    params: {
      platform: 'instagram',
      fields: 'id,updated_time,messages{id,message,from,created_time,attachments}',
      limit,
      access_token: accessToken,
    },
  });
  return res.data.data;
};

/**
 * Fetch a single conversation thread.
 */
export const fetchIGConversation = async (conversationId, accessToken) => {
  const res = await axios.get(`${BASE_URL}/${conversationId}`, {
    params: {
      fields: 'id,updated_time,messages{id,message,from,created_time,attachments}',
      access_token: accessToken,
    },
  });
  return res.data;
};

/**
 * Send a DM reply in a conversation.
 */
export const sendIGMessage = async (igBusinessId, recipientIgsid, message, accessToken) => {
  const res = await axios.post(`${BASE_URL}/${igBusinessId}/messages`, {
    recipient: { id: recipientIgsid },
    message: { text: message },
  }, {
    params: { access_token: accessToken },
  });
  return res.data;
};

/**
 * Fetch basic account-level insights.
 */
export const fetchIGInsights = async (igBusinessId, accessToken, period = 'day') => {
  const metrics = [
    'reach',
    'views',
    'profile_views',
    'website_clicks',
    'accounts_engaged',
    'total_interactions',
    'likes',
    'comments',
    'shares',
    'saves'
    ];

  const totalInsights  = await axios.get(`${BASE_URL}/${igBusinessId}/insights`, {
    params: {
      metric: metrics.join(','),
      period,
      metric_type: 'total_value',
      access_token: accessToken,
    },
  });

  const followerInsights = await axios.get(`${BASE_URL}/${igBusinessId}/insights`, {
    params: {
        metric: 'follower_count',
        period: 'day',
        access_token: accessToken
    }
    });

  const insights = [
    ...totalInsights.data.data,
    ...followerInsights.data.data
    ];

  return insights;
};

/**
 * Fetch insights for a specific media post.
 */
export const fetchIGMediaInsights = async (mediaId, accessToken) => {
  const res = await axios.get(`${BASE_URL}/${mediaId}/insights`, {
    params: {
      metric: 'impressions,reach,engagement,saved,video_views',
      access_token: accessToken,
    },
  });
  return res.data.data;
};