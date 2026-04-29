import jwt from "jsonwebtoken";
import { FormTokenUsage } from "../models/missingDataCampaigns.model.js";

const SECRET = process.env.FORM_JWT_SECRET;
const EXPIRY = process.env.FORM_JWT_EXPIRY || "7d"; // how long the form link is valid

if (!SECRET) {
  throw new Error("FORM_JWT_SECRET is not set in environment variables.");
}

/**
 * Creates a signed JWT embedding the fan's objectId.
 * @param {string} fanId - MongoDB ObjectId (as string)
 * @returns {string} signed JWT token
 */
export function createFormToken(fanId) {
  return jwt.sign({ sub: fanId }, SECRET, { expiresIn: EXPIRY });
}

/**
 * Verifies and decodes a form token.
 * @param {string} token
 * @returns {{ sub: string, iat: number, exp: number }} decoded payload
 * @throws if token is invalid or expired
 */
export function verifyFormToken(token) {
  return jwt.verify(token, SECRET);
}

/**
 * Checks if a token has already been used.
 * Returns the usage record if it exists, null otherwise.
 *
 * @param {string} token - The JWT token
 * @returns {Promise<Object|null>} Usage record or null
 */
export async function checkTokenUsage(token) {
  try {
    const usage = await FormTokenUsage.findOne({ token }).lean();
    return usage || null;
  } catch (err) {
    console.error('[checkTokenUsage]', err);
    throw err;
  }
}

/**
 * Records that a token has been successfully used.
 * Call this after successful form submission.
 *
 * @param {string} token         - The JWT token
 * @param {string} fanId         - The fan's MongoDB ObjectId (as string)
 * @param {object} submissionData - The form submission payload
 * @returns {Promise<Object>} The created usage record
 */
export async function markTokenAsUsed(token, fanId, submissionData = {}) {
  try {
    const usage = await FormTokenUsage.create({
      token,
      fan_id: fanId,
      submission_payload: submissionData,
      used_at: new Date(),
    });
    return usage;
  } catch (err) {
    console.error('[markTokenAsUsed]', err);
    throw err;
  }
}

/**
 * Cleans up expired tokens from the usage table.
 * Run this periodically (e.g., via a cron job or background task).
 *
 * @param {number} daysOld - Delete tokens older than N days (default: 14)
 * @returns {Promise<{ deletedCount: number }>}
 */
export async function purgeExpiredTokenUsage(daysOld = 14) {
  try {
    const cutoffDate = new Date(Date.now() - daysOld * 24 * 60 * 60 * 1000);
    const result = await FormTokenUsage.deleteMany({
      used_at: { $lt: cutoffDate },
    });
    return { deletedCount: result.deletedCount };
  } catch (err) {
    console.error('[purgeExpiredTokenUsage]', err);
    throw err;
  }
}