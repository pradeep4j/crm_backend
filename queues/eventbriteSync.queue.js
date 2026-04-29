/**
 * eventbriteSync.queue.js
 *
 * BullMQ queues for the Eventbrite sync pipeline.
 *
 * IMPORTANT – Why we don't pass getRedisClient() directly into BullMQ:
 * BullMQ internally calls .duplicate() on whatever connection you give it,
 * putting those duplicates into blocking/subscriber mode. If you hand it your
 * shared cache client, BullMQ will duplicate THAT connection and steal it from
 * your cache layer. Instead, we extract the raw config from your existing redis
 * setup and let BullMQ manage its own pool — same Redis server, isolated clients.
 */

import { Queue, QueueEvents } from "bullmq";
import { getRedisClient } from "../config/redis.js"; // adjust path to match your project

// ---------------------------------------------------------------------------
// Extract the ioredis config from your existing client so BullMQ uses the
// exact same Redis server / auth / TLS settings — no duplication of env vars
// ---------------------------------------------------------------------------
// function getBullMQConnection() {
//   const client = getRedisClient();

//   // ioredis exposes the resolved options on client.options
//   const { host, port, password, db, tls, family } = client.options;

//   return {
//     host,
//     port,
//     password,
//     db,
//     tls,
//     family,
//     maxRetriesPerRequest: null,    // BullMQ hard requirement
//     enableReadyCheck: false,       // BullMQ manages its own ready-check
//     lazyConnect: true,             // BullMQ connects on demand
//   };
// }

function getBullMQConnection() {
  // Read directly from the environment to avoid lazy-initialization Promise traps
  // and to ensure BullMQ gets its own dedicated connection configuration.
  return {
    host: process.env.REDIS_HOST || 'localhost',
    port: process.env.REDIS_PORT || 6379,
    password: process.env.REDIS_PASSWORD,
    db: process.env.REDIS_DB || 0,
    
    // BullMQ specific requirements:
    maxRetriesPerRequest: null,    // BullMQ hard requirement
    enableReadyCheck: false,       // BullMQ manages its own ready-check
    lazyConnect: true,             // BullMQ connects on demand
  };
}

// Build once at module load — both queues and their QueueEvents share this config.
// Exported so workers can pass the same config to their Worker instances.
export const bullMQConnection = getBullMQConnection();

// ---------------------------------------------------------------------------
// Queue names — single source of truth
// ---------------------------------------------------------------------------
export const QUEUE_NAMES = {
  SYNC_EVENTS: "eventbrite-sync-events",
  SYNC_ORDERS: "eventbrite-sync-orders",
  SYNC_ATTENDEES: "eventbrite-sync-attendees",
  PROCESS_WEBHOOK: "eventbrite-process-webhook",
};

// ---------------------------------------------------------------------------
// Queue instances
// ---------------------------------------------------------------------------

/**
 * Stage 1 – Fetches all events for an Eventbrite organizer,
 * upserts them into MasterEvents, then fans out one SYNC_ORDERS job per event.
 *
 * Job payload shape:
 * {
 *   organizationId:       string   // your internal MongoDB ObjectId
 *   externalOrganizerId:  string   // the Eventbrite organizer ID
 * }
 */
export const syncEventsQueue = new Queue(QUEUE_NAMES.SYNC_EVENTS, {
  connection: bullMQConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 5_000 }, // 5s → 25s → 125s
    removeOnComplete: { count: 100 },
    removeOnFail: false,
  },
});

/**
 * Stage 2 – Fetches all orders for a single event and upserts into MasterOrders.
 *
 * Job payload shape:
 * {
 *   organizationId:   string   // your internal MongoDB ObjectId
 *   externalEventId:  string   // the Eventbrite event ID
 *   masterEventId:    string   // the MasterEvent _id in MongoDB
 * }
 */
export const syncOrdersQueue = new Queue(QUEUE_NAMES.SYNC_ORDERS, {
  connection: bullMQConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 5_000 },
    removeOnComplete: { count: 500 },
    removeOnFail: false,
  },
});

/**
 * Stage 3 – Fetches all attendees (tickets) for a single event and upserts into FanProfiles.
 *
 * Job payload shape:
 * {
 * organizationId:   string   // your internal MongoDB ObjectId
 * externalEventId:  string   // the Eventbrite event ID
 * masterEventId:    string   // the MasterEvent _id in MongoDB
 * }
 */
export const syncAttendeesQueue = new Queue(QUEUE_NAMES.SYNC_ATTENDEES, {
  connection: bullMQConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 5_000 },
    removeOnComplete: { count: 500 },
    removeOnFail: false,
  },
});

export const processWebhookQueue = new Queue(QUEUE_NAMES.PROCESS_WEBHOOK, {
  connection: bullMQConnection,
  defaultJobOptions: {
    attempts: 5, // Higher retries for live data
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: { count: 1000 },
  },
});

// ---------------------------------------------------------------------------
// QueueEvents — used for monitoring / waiting in tests
// ---------------------------------------------------------------------------
export const syncEventsQueueEvents = new QueueEvents(QUEUE_NAMES.SYNC_EVENTS, {
  connection: bullMQConnection,
});

export const syncOrdersQueueEvents = new QueueEvents(QUEUE_NAMES.SYNC_ORDERS, {
  connection: bullMQConnection,
});

export const syncAttendeesQueueEvents = new QueueEvents(QUEUE_NAMES.SYNC_ATTENDEES, {
  connection: bullMQConnection,
});

export const processWebhookQueueEvents = new QueueEvents(QUEUE_NAMES.PROCESS_WEBHOOK, {
  connection: bullMQConnection
});