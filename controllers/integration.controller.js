// controllers/integrations.controller.js

import axios from 'axios';
import * as metaOAuth from '../services/metaOAuth.service.js';
import * as cryptoUtil from '../utils/crypto.js';
import jwt from 'jsonwebtoken';
import { User } from '../models/userModel.js';
import { PlatformConnection } from '../models/platformConnectionModel.js';
import { PlatformAccount } from '../models/platformAccountModel.js';


const FB_GRAPH_URL = 'https://graph.facebook.com/v25.0';

/**
 * Utility: Fetch integration by platform
 */

async function getUserAccessToken(userId, platform = 'facebook') {
  const connection = await PlatformConnection.findOne({ userId, platform });

  if (!connection) throw new Error('Platform not connected');

  return cryptoUtil.decrypt(connection.userAccessToken);
}

async function getStoredPageToken(userId, pageId) {
  const account = await PlatformAccount.findOne({
    userId,
    platform: 'facebook',
    platformAccountId: pageId
  });

  if (!account) throw new Error('Page not found');

  return cryptoUtil.decrypt(account.accessToken);
}

async function getStoredInstagramToken(userId, accountId) {
  const account = await PlatformAccount.findOne({
    userId,
    platform: 'instagram',
    platformAccountId: accountId
  });

  if (!account) throw new Error('Instagram account not found');

  // 1. Decrypt
  let accessToken = cryptoUtil.decrypt(account.accessToken);

  // 2. Safety Clean (Fixes Code 190 "Invalid OAuth access token")
  if (typeof accessToken === 'string') {
    accessToken = accessToken.replace(/^"|"$/g, '');
  }

  // 3. Validation
  if (!accessToken || accessToken === 'undefined' || accessToken === '[object Object]') {
    throw new Error('Corrupted or invalid access token');
  }

  return accessToken;
}

/* =========================================================
   META CALLBACK
========================================================= */

// export const handleMetaCallback = async (req, res) => {
//   try {
//     // 1️⃣ Handle Webhook Verification (GET request from Meta)
//     const mode = req.query['hub.mode'];
//     const token = req.query['hub.verify_token'];
//     const challenge = req.query['hub.challenge'];

//     if (mode && token) {
//       // Use your verify token (e.g., from .env)
//       if (mode === 'subscribe' && token === 'shishank.shakher') {
//         console.log('WEBHOOK_VERIFIED');
//         return res.status(200).send(challenge);
//       }
//       return res.sendStatus(403);
//     }

//     // 2️⃣ Handle OAuth Callback
//     const { code, state } = req.query;

//     if (!code) {
//       return res.status(400).json({ message: 'Authorization code missing' });
//     }

//     // Decode state to identify the user and the platform (FB vs IG)
//     const decoded = jwt.verify(state, process.env.JWT_SECRET);
//     const { userId, platform } = decoded;

//     /**
//      * 3️⃣ Dynamic Configuration based on Platform
//      * This ensures the redirect_uri and App IDs match the initial request exactly.
//      */
//     const isInstagram = platform === 'instagram';

//     const config = {
//       clientId: process.env.META_APP_ID,
//       clientSecret: process.env.META_APP_SECRET,
//       redirectUri: process.env.META_REDIRECT_URI,
//     };

//     // 4️⃣ Exchange code for short-lived token
//     // Using URLSearchParams + POST is required for the Instagram Business flow
//     const shortTokenRes = await axios.get(
//       'https://graph.facebook.com/v25.0/oauth/access_token',
//       {
//         params: {
//           client_id: config.clientId,
//           client_secret: config.clientSecret,
//           redirect_uri: config.redirectUri,
//           code: code,
//         },
//       }
//     );

//     console.log("Short Token Response:", shortTokenRes.data);

//     const shortLivedToken = shortTokenRes.data.access_token;

//     // 5️⃣ Exchange for long-lived token (60 days)
//     // Note: Instagram uses 'ig_exchange_token', Facebook uses 'fb_exchange_token'
//     const longTokenRes = await axios.get('https://graph.facebook.com/v25.0/oauth/access_token',
//       {
//         params: {
//           grant_type: 'fb_exchange_token',
//           client_id: config.clientId,
//           client_secret: config.clientSecret,
//           'fb_exchange_token': shortLivedToken,
//         },
//       }
//     );

//     const longLivedToken = longTokenRes.data.access_token;
//     const expiresIn = longTokenRes.data.expires_in;
//     const tokenExpiry = expiresIn ? new Date(Date.now() + expiresIn * 1000) : null;


//     console.log("Short Token:", shortLivedToken);
//     console.log("Long Token:", longTokenRes.data);

//     const encryptedUserToken = cryptoUtil.encrypt(longLivedToken);

//     // 6️⃣ Save or Update the Platform Connection
//     await PlatformConnection.findOneAndUpdate(
//       { userId, platform: isInstagram ? 'instagram' : 'facebook' },
//       {
//         userAccessToken: encryptedUserToken,
//         status: 'active'
//       },
//       { upsert: true, new: true }
//     );

//     /**
//      * 7️⃣ Fetch and Store Associated Accounts
//      * For IG, we fetch the business account info. For FB, we fetch Pages.
//      */
//     if (isInstagram) {
//       /**
//        * 1️⃣ Exchange code for short-lived Facebook User Token
//        * Instagram Graph API uses Facebook OAuth
//        */
//       const shortTokenRes = await axios.get(
//         'https://graph.facebook.com/v25.0/oauth/access_token',
//         {
//           params: {
//             client_id: process.env.META_APP_ID,
//             client_secret: process.env.META_APP_SECRET,
//             redirect_uri: process.env.META_REDIRECT_URI,
//             code: code,
//           },
//         }
//       );

//       const shortLivedToken = shortTokenRes.data.access_token;

//       /**
//        * 2️⃣ Exchange for Long-Lived Token (60 days)
//        */
//       const longTokenRes = await axios.get(
//         'https://graph.facebook.com/v25.0/oauth/access_token',
//         {
//           params: {
//             grant_type: 'fb_exchange_token',
//             client_id: process.env.META_APP_ID,
//             client_secret: process.env.META_APP_SECRET,
//             fb_exchange_token: shortLivedToken,
//           },
//         }
//       );

//       const longLivedToken = longTokenRes.data.access_token;
//       const expiresIn = longTokenRes.data.expires_in;
//       const tokenExpiry = expiresIn
//         ? new Date(Date.now() + expiresIn * 1000)
//         : null;

//       const encryptedUserToken = cryptoUtil.encrypt(longLivedToken);

//       /**
//        * 3️⃣ Get Facebook Pages (IG Business Accounts are linked to Pages)
//        */
//       const pagesRes = await axios.get(
//         'https://graph.facebook.com/v25.0/me/accounts',
//         {
//           params: {
//             access_token: longLivedToken,
//             fields: 'id,name,access_token,instagram_business_account'
//           },
//         }
//       );

//       const pages = pagesRes.data.data;

//       for (const page of pages) {
//         if (!page.instagram_business_account) continue;

//         const igBusinessId = page.instagram_business_account.id;

//         /**
//          * 4️⃣ Fetch Instagram Business Account Details
//          */
//         const igDetailsRes = await axios.get(
//           `https://graph.facebook.com/v25.0/${igBusinessId}`,
//           {
//             params: {
//               fields: 'id,username,profile_picture_url,followers_count',
//               access_token: longLivedToken,
//             },
//           }
//         );

//         await PlatformAccount.findOneAndUpdate(
//           { platform: 'instagram', platformAccountId: igBusinessId },
//           {
//             userId,
//             accountName: igDetailsRes.data.username,
//             profilePicture: igDetailsRes.data.profile_picture_url,
//             accessToken: encryptedUserToken,
//             tokenExpiry,
//             status: 'active'
//           },
//           { upsert: true }
//         );
//       }

//       /**
//        * 5️⃣ Save platform connection
//        */
//       await PlatformConnection.findOneAndUpdate(
//         { userId, platform: 'instagram' },
//         {
//           userAccessToken: encryptedUserToken,
//           tokenExpiry,
//           status: 'active'
//         },
//         { upsert: true }
//       );
//     } else {
//       // Facebook flow: Fetch all Pages and check for linked IG accounts
//       const pagesRes = await axios.get('https://graph.facebook.com/v25.0/me/accounts', {
//         params: {
//           access_token: longLivedToken,
//           fields: 'id,name,access_token,category,picture,instagram_business_account'
//         }
//       });

//       console.log("Pages Response:", pagesRes.data);

//       const pages = pagesRes.data.data;

//       for (const page of pages) {
//         const encryptedPageToken = cryptoUtil.encrypt(page.access_token);

//         // Store Facebook Page
//         await PlatformAccount.findOneAndUpdate(
//           { platform: 'facebook', platformAccountId: page.id },
//           {
//             userId,
//             accountName: page.name,
//             category: page.category,
//             profilePicture: page.picture?.data?.url,
//             accessToken: encryptedPageToken,
//             status: 'active'
//           },
//           { upsert: true }
//         );

//         // Store linked Instagram Business Account if it exists
//         if (page.instagram_business_account) {
//           await PlatformAccount.findOneAndUpdate(
//             { platform: 'instagram', platformAccountId: page.instagram_business_account.id },
//             {
//               userId,
//               accountName: `${page.name} (Instagram)`,
//               accessToken: encryptedPageToken, // IG uses the Page token for many actions
//               status: 'active'
//             },
//             { upsert: true }
//           );
//         }
//       }
//     }

//     return res.redirect(
//       `${process.env.FRONTEND_URL}/integrations?success=${platform}`
//     );

//   } catch (error) {
//     console.error('Meta Callback Error:', error.response?.data || error);
//     return res.status(500).json({
//       message: 'OAuth failed',
//       details: error.response?.data || error.message
//     });
//   }
// };

export const handleMetaCallback = async (req, res) => {
  try {
 
    /* =========================================================
       1️⃣  WEBHOOK VERIFICATION  (GET from Meta during setup)
       Meta sends hub.mode + hub.verify_token + hub.challenge.
       We confirm the verify token and echo back the challenge.
    ========================================================= */
    const mode      = req.query['hub.mode'];
    const token     = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
 
    if (mode && token) {
      if (mode === 'subscribe' && token === process.env.WEBHOOK_VERIFY_TOKEN) {
        console.log('WEBHOOK_VERIFIED');
        return res.status(200).send(challenge);
      }
      return res.sendStatus(403);
    }
 
    /* =========================================================
       2️⃣  OAUTH CALLBACK  (GET redirect from Meta after login)
    ========================================================= */
    const { code, state } = req.query;
    const GRAPH = 'https://graph.facebook.com/v25.0';
 
    if (!code) {
      return res.status(400).json({ message: 'Authorization code missing' });
    }
 
    // Decode the JWT state we embedded in the auth URL to identify
    // which user is connecting and which platform they chose.
    const decoded = jwt.verify(state, process.env.JWT_SECRET);
    const { userId, platform } = decoded;
    const isInstagram = platform === 'instagram';
 
    /* =========================================================
       3️⃣  EXCHANGE CODE → SHORT-LIVED USER TOKEN
       Identical for both Facebook and Instagram Graph API flows.
       The code is single-use — we only call this ONCE.
    ========================================================= */
    const shortTokenRes = await axios.get(`${GRAPH}/oauth/access_token`, {
      params: {
        client_id:    process.env.META_APP_ID,
        client_secret: process.env.META_APP_SECRET,
        redirect_uri:  process.env.META_REDIRECT_URI,
        code,
      },
    });
 
    const shortLivedToken = shortTokenRes.data.access_token;
 
    /* =========================================================
       4️⃣  EXCHANGE SHORT-LIVED → LONG-LIVED TOKEN  (60 days)
 
       Common mistake: ig_exchange_token is for the Basic Display
       API (personal IG accounts). The Instagram GRAPH API for
       Business/Creator accounts runs on Facebook OAuth and uses
       fb_exchange_token — identical to the Facebook flow.
 
       Both platforms: same endpoint, same grant_type, same param.
    ========================================================= */
    const longTokenRes = await axios.get(`${GRAPH}/oauth/access_token`, {
      params: {
        grant_type:        'fb_exchange_token',
        client_id:         process.env.META_APP_ID,
        client_secret:     process.env.META_APP_SECRET,
        fb_exchange_token: shortLivedToken,
      },
    });
 
    const longLivedToken = longTokenRes.data.access_token;
    const expiresIn      = longTokenRes.data.expires_in;
    const tokenExpiry    = expiresIn
      ? new Date(Date.now() + expiresIn * 1000)
      : null;
 
    const encryptedUserToken = cryptoUtil.encrypt(longLivedToken);
 
    /* =========================================================
       5️⃣  SAVE PLATFORM CONNECTION  (user-level token)
       One PlatformConnection document per user per platform.
       Upsert so reconnecting an existing account refreshes it.
    ========================================================= */
    await PlatformConnection.findOneAndUpdate(
      { userId, platform },
      {
        userAccessToken: encryptedUserToken,
        tokenExpiry,
        status: 'active',
        failureCount: 0,
        lastRefreshed: new Date(),
      },
      { upsert: true, new: true }
    );
 
    /* =========================================================
       6️⃣  FETCH FACEBOOK PAGES + LINKED IG BUSINESS ACCOUNTS
 
       Why Pages for an Instagram connect?
       Instagram Business/Creator accounts are always linked to
       a Facebook Page. The Page's access token is what the
       Instagram Graph API actually uses for most calls.
 
       So for BOTH platforms we:
         a) Call /me/accounts to get all Pages the user manages
         b) Store each Page as a facebook PlatformAccount
         c) If a Page has instagram_business_account, fetch the
            IG profile details and store it as an instagram
            PlatformAccount — using the PAGE token (not user token)
    ========================================================= */
    const pagesRes = await axios.get(`${GRAPH}/me/accounts`, {
      params: {
        access_token: longLivedToken,
        fields: 'id,name,access_token,category,picture,instagram_business_account',
      },
    });
 
    const pages = pagesRes.data?.data ?? [];
 
    if (!pages.length) {
      console.warn(`[MetaCallback] No pages found for userId=${userId} platform=${platform}`);
    }
 
    for (const page of pages) {
      // Page tokens are already long-lived when obtained from a long-lived user token.
      const encryptedPageToken = cryptoUtil.encrypt(page.access_token);
 
      /* ── Facebook Page ─────────────────────────────────── */
      // Store for both flows — FB Pages are always the auth anchor
      // for the IG Graph API, so we need them regardless of platform.
      await PlatformAccount.findOneAndUpdate(
        { platform: 'facebook', platformAccountId: page.id },
        {
          userId,
          accountName:    page.name,
          category:       page.category ?? null,
          profilePicture: page.picture?.data?.url ?? null,
          accessToken:    encryptedPageToken,
          tokenExpiry,
          status: 'active',
          failureCount: 0,
        },
        { upsert: true, new: true }
      );
 
      /* ── Instagram Business Account ────────────────────── */
      if (!page.instagram_business_account?.id) continue;
 
      const igBusinessId = page.instagram_business_account.id;
 
      // Fetch full IG profile details using the long-lived user token.
      // (Page token also works here, but user token is fine at this stage.)
      let igDetails = null;
      try {
        const igDetailsRes = await axios.get(`${GRAPH}/${igBusinessId}`, {
          params: {
            fields:       'id,username,profile_picture_url,followers_count',
            access_token: longLivedToken,
          },
        });
        igDetails = igDetailsRes.data;
      } catch (igErr) {
        // Don't abort the whole callback if one IG account lookup fails.
        console.error(`[MetaCallback] Failed to fetch IG details for ${igBusinessId}:`, igErr.response?.data ?? igErr.message);
      }
 
      await PlatformAccount.findOneAndUpdate(
        { platform: 'instagram', platformAccountId: igBusinessId },
        {
          userId,
          accountName:    igDetails?.username ?? `${page.name} (Instagram)`,
          profilePicture: igDetails?.profile_picture_url ?? null,
          // ⚠️  IMPORTANT: IG Graph API calls are authenticated with the
          // PAGE token, not the user token. Store the page token here.
          accessToken:    encryptedPageToken,
          tokenExpiry,
          status: 'active',
          failureCount: 0,
        },
        { upsert: true, new: true }
      );
 
      console.log(`[MetaCallback] Stored IG account: @${igDetails?.username ?? igBusinessId} for userId=${userId}`);
    }
 
    /* =========================================================
       7️⃣  REDIRECT BACK TO FRONTEND
       The frontend reads ?success=facebook or ?success=instagram
       to show the right toast and navigate to the right tab.
    ========================================================= */
    return res.redirect(
      `${process.env.FRONTEND_URL}/integrations?success=${platform}`
    );
 
  } catch (error) {
    console.error('[MetaCallback] Error:', error.response?.data ?? error.message);
 
    // Redirect to frontend with error so the UI can show feedback,
    // rather than leaving the user on a raw JSON error page.
    return res.redirect(
      `${process.env.FRONTEND_URL}/integrations?error=oauth_failed`
    );
  }
};

/* =========================================================
   INSTAGRAM
========================================================= */
export const getInstagramStatus = async (req, res) => {
  try {
    // 1. Check if the connection exists (Token level)
    const connection = await PlatformConnection.findOne({
      userId: req.user.id,
      platform: 'instagram'
    });

    if (!connection) {
      return res.json({ connected: false });
    }

    // 2. Fetch the actual account profile details (Name, ID, etc.)
    const account = await PlatformAccount.findOne({
      userId: req.user.id,
      platform: 'instagram'
    });

    // 3. Return a unified status object
    return res.json({
      connected: true,
      status: connection.status,
      tokenExpiry: connection.tokenExpiry || null,
      accountName: account?.accountName || 'Unknown Instagram Account',
      profilePicture: account?.profilePicture || null,
      platformAccountId: account?.platformAccountId || null,
      // Useful for the frontend "Syncing" indicators
      lastSync: account?.updatedAt || null 
    });

  } catch (error) {
    console.error('Instagram Status Error:', error);
    return res.status(500).json({ message: 'Failed to fetch Instagram status' });
  }
};

export const getInstagramAuthUrl = async (req, res) => {
  try {
    const state = metaOAuth.generateState(req.user.id, 'instagram');
    const url = metaOAuth.getInstagramAuthUrl(state);

    return res.json({ url });
  } catch (error) {
    console.error('Instagram Auth URL Error:', error);
    return res.status(500).json({ message: 'Failed to generate Instagram auth URL' });
  }
};

export const disconnectInstagram = async (req, res) => {
  try {
    // 1. Find the specific Instagram connection
    const connection = await PlatformConnection.findOne({
      userId: req.user.id,
      platform: 'instagram'
    });

    if (!connection) {
      return res.status(404).json({ message: 'Instagram connection not found' });
    }

    // 2. Optional: Revoke the token with Meta
    // Only perform this if you want to explicitly kill the session on Meta's end
    try {
      const decryptedToken = cryptoUtil.decrypt(connection.userAccessToken);
      // Ensure your metaOAuth utility is updated to handle the IG revoke endpoint
      await metaOAuth.revokeToken(decryptedToken); 
    } catch (revokeError) {
      console.warn('Meta token revocation failed, proceeding with local deletion:', revokeError.message);
    }

    // 3. Delete all associated Instagram accounts for this user
    await PlatformAccount.deleteMany({
      userId: req.user.id,
      platform: 'instagram'
    });

    // 4. Delete the primary platform connection record
    await PlatformConnection.deleteOne({ _id: connection._id });

    return res.json({ 
      success: true, 
      message: 'Instagram disconnected successfully' 
    });

  } catch (error) {
    console.error('Instagram Disconnect Error:', error);
    return res.status(500).json({ message: 'Failed to disconnect Instagram' });
  }
};

// 1. Get Connected Accounts from DB
export const getInstagramAccounts = async (req, res) => {
  try {
    const accounts = await PlatformAccount.find({
      userId: req.user.id,
      platform: 'instagram'
    });
    res.json(accounts);
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch Instagram accounts' });
  }
};

export const getInstagramAnalytics = async (req, res) => {
  const { accountId } = req.params;
  
  // Default metrics if none provided (matches your FB hardcoded style, but flexible)
  const metrics = req.query.metrics || 'impressions,reach,profile_views';
  const period = req.query.period || 'day';

  try {
    // 1. Get Token using the new helper
    const accessToken = await getStoredInstagramToken(req.user._id, accountId);

    // 2. Make Graph API Call
    const response = await axios.get(
      `https://graph.facebook.com/v25.0/${accountId}/insights`,
      {
        params: {
          metric: metrics,
          period: period,
          access_token: accessToken
        }
      }
    );

    // 3. Return consistent structure
    // Facebook API returns { data: [...] }, so we pass that through
    res.status(200).json({ data: response.data.data });

  } catch (error) {
    console.error('IG Analytics Error:', error.response?.data || error.message);
    
    res.status(500).json({
      message: 'Error fetching Instagram analytics',
      error: error.response?.data
    });
  }
};

// 3. Get "Leads" (Recent Media/Comments example)
// Instagram doesn't have "Leads" objects like FB, so we often fetch recent media interactions
export const getInstagramLeads = async (req, res) => {
  const { accountId } = req.params;

  try {
    const account = await PlatformAccount.findOne({ 
        platformAccountId: accountId, 
        userId: req.user.id 
    });
    const accessToken = cryptoUtil.decrypt(account.accessToken);

    // Example: Fetching recent media to see comments/engagement
    const response = await axios.get(`https://graph.facebook.com/v25.0/${accountId}/media`, {
      params: {
        fields: 'id,caption,comments_count,like_count,timestamp,permalink',
        limit: 10,
        access_token: accessToken
      }
    });

    res.json(response.data);
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch Instagram content' });
  }
};
