// import crypto from 'crypto';

// const ALGORITHM = 'aes-256-gcm';
// const SECRET_KEY = process.env.ENCRYPTION_KEY; // Must be 32 characters
// const IV_LENGTH = 16;

// export const encrypt = (text) => {
//   const iv = crypto.randomBytes(IV_LENGTH);
//   const cipher = crypto.createCipheriv(ALGORITHM, Buffer.from(SECRET_KEY), iv);
//   let encrypted = cipher.update(text, 'utf8', 'hex');
//   encrypted += cipher.final('hex');
//   const authTag = cipher.getAuthTag().toString('hex');
//   return `${iv.toString('hex')}:${authTag}:${encrypted}`;
// };

// export const decrypt = (payload) => {
//   const { iv, authTag, encrypted } = payload;

//   const decipher = crypto.createDecipheriv(
//     ALGORITHM,
//     Buffer.from(SECRET_KEY),
//     Buffer.from(iv, 'hex')
//   );

//   decipher.setAuthTag(Buffer.from(authTag, 'hex'));

//   let decrypted = decipher.update(encrypted, 'hex', 'utf8');
//   decrypted += decipher.final('utf8');

//   return decrypted;
// };

import crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';

const getKey = () => {
  return crypto
    .createHash('sha256')
    .update(process.env.SECRET_KEY)
    .digest(); // always 32 bytes
};

export const encrypt = (text) => {
  const key = getKey();

  const iv = crypto.randomBytes(12); // 12 bytes for GCM

  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  const authTag = cipher.getAuthTag();

  return {
    encrypted,
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
  };
};

export const decrypt = (payload) => {
  const key = getKey();

  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    key,
    Buffer.from(payload.iv, 'hex')
  );

  decipher.setAuthTag(Buffer.from(payload.authTag, 'hex'));

  let decrypted = decipher.update(payload.encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');

  return decrypted;
};