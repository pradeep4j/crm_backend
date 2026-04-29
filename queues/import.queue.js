import { Queue } from "bullmq";

// Shared Redis connection config — import this wherever you need the queue
export const redisConnection = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
};

// One queue, one job type — keeps it simple
export const importQueue = new Queue("fan-import", {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: { age: 60 * 60 * 24 }, // keep completed jobs for 24h (for status polling)
    removeOnFail: { age: 60 * 60 * 24 * 7 },  // keep failed jobs for 7 days
  },
});