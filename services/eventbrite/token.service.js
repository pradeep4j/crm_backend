// token.service.js
import crypto from 'crypto';
import { PlatformConnection } from '../../models/platformConnectionModel.js';
import { PlatformAccount } from '../../models/platformAccountModel.js';
import { encrypt } from '../../utils/crypto.js';
import 'dotenv/config';
// console.log("wew" + process.env.EVENTBRITE_ENCRYPTION_KEY);
const algorithm = 'aes-256-gcm';
const key = Buffer.from(process.env.EVENTBRITE_ENCRYPTION_KEY, 'hex');

// export const encrypt = (text) => {
//     console.log("Key: ", key);
//   const iv = crypto.randomBytes(16);
//   const cipher = crypto.createCipheriv(algorithm, key, iv);
//   let encrypted = cipher.update(text, 'utf8', 'hex');
//   encrypted += cipher.final('hex');
//   const authTag = cipher.getAuthTag().toString('hex');

//   return {
//     encrypted,
//     iv: iv.toString('hex'),
//     authTag
//   };
// };

export const saveEventbriteConnection = async (userId, token) => {
  const encryptedToken = encrypt(token);

  await PlatformConnection.findOneAndUpdate(
    { userId, platform: 'eventbrite' },
    {
      userAccessToken: encryptedToken, // store as object
      status: 'active'
    },
    { upsert: true }
  );
};