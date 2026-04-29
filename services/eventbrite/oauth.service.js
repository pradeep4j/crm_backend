// oauth.service.js
import axios from 'axios';
import qs from 'qs';
import { saveEventbriteConnection } from './token.service.js';
import { PlatformAccount } from '../../models/platformAccountModel.js';
import { encrypt } from '../../utils/crypto.js';

export const exchangeCodeForToken = async (code, userId) => {
    // console.log(process.env.EB_API_KEY, process.env.EB_CLIENT_SECRET, process.env.EB_REDIRECT_URI);
  const { data } = await axios.post(
    'https://www.eventbrite.com/oauth/token',
    qs.stringify({
      code,
      client_id: process.env.EB_API_KEY,
      client_secret: process.env.EB_CLIENT_SECRET,
      grant_type: 'authorization_code',
      redirect_uri: process.env.EB_REDIRECT_URI,
    }),
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
  );

  const accessToken = data.access_token;

  await saveEventbriteConnection(userId, accessToken);
  await syncEventbriteParentUser(userId, accessToken);

  return true;
};


export const syncEventbriteParentUser = async (userId, accessToken) => {
  try {
    const headers = { Authorization: `Bearer ${accessToken}` };

    // 1. Fetch user profile AND organizations in parallel
    const [{ data: ebUser }, { data: ebOrgs }] = await Promise.all([
      axios.get("https://www.eventbriteapi.com/v3/users/me/", { headers }),
      axios.get("https://www.eventbriteapi.com/v3/users/me/organizations/", { headers }),
    ]);

    const encryptedToken = encrypt(accessToken);

    // console.log("Eventbrite Orgs: ", ebOrgs);

    await PlatformAccount.findOneAndUpdate(
      {
        userId,
        platform: "eventbrite",
        platformAccountId: ebUser.id,
      },
      {
        accountName: ebUser.name,
        category: "parent_user",
        accessToken: encryptedToken,
        externalOrganizationId: ebOrgs.organizations[0]?.id,  // ← stored once here
        status: "active",
        lastSyncedFromUser: new Date(),
        failureCount: 0,
      },
      { upsert: true, new: true }
    );

    console.log(`Successfully synced Eventbrite Parent User (${ebUser.id}) for CRM user ${userId}`);
    return true;

  } catch (error) {
    console.error("Error syncing Eventbrite Parent User:", error?.response?.data || error.message);
    throw new Error("Failed to sync Eventbrite Parent User");
  }
};