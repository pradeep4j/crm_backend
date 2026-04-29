import { crmQueue } from "./queues/crm.queue.js";

async function testQueue() {
  await crmQueue.add("TEST_JOB", { hello: "world" });
  console.log("✅ Job added to crmQueue");
  process.exit(0);
}

testQueue();