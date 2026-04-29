import cron from "node-cron";
import { PlatformConnection } from "../models/platformConnectionModel.js";
import { PlatformAccount } from "../models/platformAccountModel.js";
import * as cryptoUtil from '../utils/crypto.js';
import axios from "axios";

let isRunning = false;

const LOOKAHEAD_MINUTES = 60;

const refreshMetaUserToken = async (connection, decryptedToken) => {
  const response = await axios.get(
    `https://graph.facebook.com/v19.0/oauth/access_token`,
    {
      params: {
        grant_type: "fb_exchange_token",
        client_id: process.env.META_APP_ID,
        client_secret: process.env.META_APP_SECRET,
        fb_exchange_token: decryptedToken,
      },
    }
  );

  return {
    accessToken: response.data.access_token,
    expiresIn: response.data.expires_in,
  };
};

const refreshEventbriteToken = async (connection) => {
  if (!connection.refreshToken)
    throw new Error("No refresh token");

  const response = await axios.post(
    "https://www.eventbrite.com/oauth/token",
    new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: connection.refreshToken,
      client_id: process.env.EVENTBRITE_CLIENT_ID,
      client_secret: process.env.EVENTBRITE_CLIENT_SECRET,
    }),
    { headers: { "Content-Type": "application/x-www-form-urlencoded" } }
  );

  return {
    accessToken: response.data.access_token,
    refreshToken: response.data.refresh_token,
    expiresIn: response.data.expires_in,
  };
};

const refreshConnection = async (connection) => {
  try {
    const decryptedToken = cryptoUtil.decrypt(connection.userAccessToken);

    let result;

    if (connection.platform === "facebook" || connection.platform === "instagram") {
      result = await refreshMetaUserToken(connection, decryptedToken);
    }

    if (connection.platform === "eventbrite") {
      result = await refreshEventbriteToken(connection);
    }

    const encrypted = cryptoUtil.encrypt(result.accessToken);

    await PlatformConnection.findByIdAndUpdate(connection._id, {
      userAccessToken: encrypted,
      refreshToken: result.refreshToken || connection.refreshToken,
      tokenExpiry: new Date(Date.now() + result.expiresIn * 1000),
      lastRefreshed: new Date(),
      $inc: { refreshCount: 1 },
      failureCount: 0,
      status: "active",
    });

    // 🔥 If Meta → regenerate page tokens
    if (connection.platform === "facebook" || connection.platform === "instagram") {
      await regeneratePageTokens(connection.userId, result.accessToken);
    }

  } catch (err) {
    await PlatformConnection.findByIdAndUpdate(connection._id, {
      $inc: { failureCount: 1 },
      status: "action_required",
    });
  }
};

const regeneratePageTokens = async (userId, userToken) => {
  const pages = await axios.get(
    `https://graph.facebook.com/v19.0/me/accounts`,
    { params: { access_token: userToken } }
  );

  for (const page of pages.data.data) {
    const encrypted = cryptoUtil.encrypt(page.access_token);

    await PlatformAccount.findOneAndUpdate(
      { userId, platformAccountId: page.id },
      {
        accessToken: encrypted,
        tokenExpiry: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000),
        lastSyncedFromUser: new Date(),
        status: "active",
      }
    );
  }
};

const runWorker = async () => {
  if (isRunning) return;
  isRunning = true;

  try {
    const cutoff = new Date(Date.now() + LOOKAHEAD_MINUTES * 60000);

    const expiringConnections = await PlatformConnection.find({
      status: "active",
      tokenExpiry: { $lte: cutoff },
    });

    for (const connection of expiringConnections) {
      await refreshConnection(connection);
    }
  } finally {
    isRunning = false;
  }
};

export const startPlatformTokenWorker = () => {
  console.log("[TOKEN WORKER] Initializing cron...");

  const task = cron.schedule("*/5 * * * *", async () => {
    console.log("[TOKEN WORKER] Cron triggered at:", new Date().toISOString());
    await runWorker();
  });

  console.log("[TOKEN WORKER] Cron scheduled:", task.getStatus());
};