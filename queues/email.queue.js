import { Queue } from 'bullmq';
import { getRedisClient } from "../config/redis.js";

const connection = getRedisClient();

export const emailQueue = new Queue("email-fetch", {
  connection
});