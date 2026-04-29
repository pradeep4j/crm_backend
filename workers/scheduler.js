import { Worker } from "bullmq";
import { fetchUnreadEmails } from "../modules/email/email.fetcher.js";
import { processEmails } from "../modules/email/email.processor.js";
import { getRedisClient } from "../config/redis.js";
import { emailQueue } from "../queues/email.queue.js";

// 👇 TEMP: hardcode for testing (replace later with dynamic organizer context)
const ORGANIZER_ID = process.env.BCX_ORG_ID;

export async function startScheduler() {
  await emailQueue.add(
    "fetch-job",
    {},
    {
      repeat: {
        every: 3600000
      },
      removeOnComplete: true,
      removeOnFail: false,

      attempts: 3,
      backoff: {
        type: "exponential",
        delay: 5000
      }
    }
  );
}

export const worker = new Worker(
  "email-fetch",
  async () => {
    try {
      console.log("[WORKER EMAIL] Fetching Emails");

      const emails = await fetchUnreadEmails();
      // console.log("Emails: ", emails);

      if (!emails?.length) {
        console.log("[WORKER EMAIL] No new emails");
        return;
      }

      console.log("[WORKER EMAIL] Processing Emails:", emails.length);

      await processEmails(emails, ORGANIZER_ID);

    } catch (err) {
      console.error("[WORKER EMAIL] Error:", err);
      throw err; // 👈 IMPORTANT: let BullMQ mark job as failed
    }
  },
  {
    connection: getRedisClient(),
    concurrency: 2
  }
);

worker.on("completed", () => {
  console.log("[WORKER EMAIL] Job completed");
});

worker.on("failed", (job, err) => {
  console.error("[WORKER EMAIL] Job failed:", err);
});
