import redis from "./config/redis.js";

await redis.set("test_key", "CRM_WORKING");
const value = await redis.get("test_key");

console.log("Redis test value:", value);
process.exit(0);