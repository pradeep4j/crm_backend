import Redis from 'ioredis';
import logger from './logger.js';

let redisClient = null;
let isReady = false;

// Initialize Redis client
export const initializeRedis = () => {
  return new Promise((resolve, reject) => {
    const redisConfig = {
      host: process.env.REDIS_HOST || 'localhost',
      port: process.env.REDIS_PORT || 6379,
      password: process.env.REDIS_PASSWORD,
      db: process.env.REDIS_DB || 0,
      retryStrategy: (times) => {
        const delay = Math.min(times * 50, 2000);
        return delay;
      },
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      lazyConnect: false
    };

    redisClient = new Redis(redisConfig);

    redisClient.on('connect', () => {
      logger.info('Redis client connected');
    });

    redisClient.on('ready', () => {
      isReady = true;
      logger.info('Redis client ready');
      resolve(redisClient);
    });

    redisClient.on('error', (error) => {
      isReady = false;
      logger.error('Redis client error:', error);
      reject(error);
    });

    redisClient.on('close', () => {
      isReady = false;
      logger.warn('Redis client connection closed');
    });

    redisClient.on('reconnecting', (time) => {
      logger.info(`Redis client reconnecting in ${time}ms`);
    });

    return redisClient;
  });
};

// Get Redis client
export const getRedisClient = () => {
  if (!redisClient) {
    console.warn('[Redis] Client requested before initialization, initializing now...');
    return initializeRedis(); // lazy init
  }
  return redisClient;
};

// Check if Redis is ready
export const isRedisReady = () => isReady;

// Cache operations with error handling
export const cache = {
  // Get value from cache
  async get(key) {
    try {
      if (!isReady) return null;
      
      const value = await redisClient.get(key);
      if (value) {
        logger.logCache('GET', key, true);
        return JSON.parse(value);
      }
      logger.logCache('GET', key, false);
      return null;
    } catch (error) {
      logger.error('Redis GET error:', { key, error: error.message });
      return null;
    }
  },

  // Set value in cache
  async set(key, value, ttl = 3600) {
    try {
      if (!isReady) return false;
      
      const serialized = JSON.stringify(value);
      if (ttl) {
        await redisClient.setex(key, ttl, serialized);
      } else {
        await redisClient.set(key, serialized);
      }
      logger.logCache('SET', key);
      return true;
    } catch (error) {
      logger.error('Redis SET error:', { key, error: error.message });
      return false;
    }
  },

  // Delete from cache
  async del(key) {
    try {
      if (!isReady) return false;
      
      await redisClient.del(key);
      logger.logCache('DELETE', key);
      return true;
    } catch (error) {
      logger.error('Redis DELETE error:', { key, error: error.message });
      return false;
    }
  },

  // Delete multiple keys by pattern
  async delPattern(pattern) {
    try {
      if (!isReady) return false;
      
      const keys = await redisClient.keys(pattern);
      if (keys.length > 0) {
        await redisClient.del(...keys);
        logger.logCache('DELETE_PATTERN', pattern);
      }
      return true;
    } catch (error) {
      logger.error('Redis DELETE_PATTERN error:', { pattern, error: error.message });
      return false;
    }
  },

  // Check if key exists
  async exists(key) {
    try {
      if (!isReady) return false;
      
      const exists = await redisClient.exists(key);
      return exists === 1;
    } catch (error) {
      logger.error('Redis EXISTS error:', { key, error: error.message });
      return false;
    }
  },

  // Set expiration on key
  async expire(key, ttl) {
    try {
      if (!isReady) return false;
      
      await redisClient.expire(key, ttl);
      return true;
    } catch (error) {
      logger.error('Redis EXPIRE error:', { key, error: error.message });
      return false;
    }
  },

  // Increment counter
  async incr(key) {
    try {
      if (!isReady) return 0;
      
      const value = await redisClient.incr(key);
      return value;
    } catch (error) {
      logger.error('Redis INCR error:', { key, error: error.message });
      return 0;
    }
  },

  // Add to set
  async sadd(key, ...members) {
    try {
      if (!isReady) return false;
      
      await redisClient.sadd(key, ...members);
      return true;
    } catch (error) {
      logger.error('Redis SADD error:', { key, error: error.message });
      return false;
    }
  },

  // Get set members
  async smembers(key) {
    try {
      if (!isReady) return [];
      
      const members = await redisClient.smembers(key);
      return members;
    } catch (error) {
      logger.error('Redis SMEMBERS error:', { key, error: error.message });
      return [];
    }
  },

  // Hash operations
  async hset(key, field, value) {
    try {
      if (!isReady) return false;
      
      await redisClient.hset(key, field, JSON.stringify(value));
      return true;
    } catch (error) {
      logger.error('Redis HSET error:', { key, field, error: error.message });
      return false;
    }
  },

  async hget(key, field) {
    try {
      if (!isReady) return null;
      
      const value = await redisClient.hget(key, field);
      return value ? JSON.parse(value) : null;
    } catch (error) {
      logger.error('Redis HGET error:', { key, field, error: error.message });
      return null;
    }
  },

  async hgetall(key) {
    try {
      if (!isReady) return {};
      
      const hash = await redisClient.hgetall(key);
      const result = {};
      for (const [field, value] of Object.entries(hash)) {
        result[field] = JSON.parse(value);
      }
      return result;
    } catch (error) {
      logger.error('Redis HGETALL error:', { key, error: error.message });
      return {};
    }
  }
};

// Cache key generators
export const cacheKeys = {
  // Event cache keys
  event: (id) => `event:${id}`,
  eventList: (filters = {}) => `events:${JSON.stringify(filters)}`,
  eventsByOrganizer: (organizerId) => `events:organizer:${organizerId}`,
  eventsByVenue: (venueId) => `events:venue:${venueId}`,
  eventAnalytics: (eventId) => `analytics:event:${eventId}`,
  
  // User cache keys
  user: (id) => `user:${id}`,
  userByEmail: (email) => `user:email:${email}`,
  userOrders: (userId) => `orders:user:${userId}`,
  userNotifications: (userId) => `notifications:user:${userId}`,
  
  // Order cache keys
  order: (id) => `order:${id}`,
  orderByNumber: (number) => `order:number:${number}`,
  
  // Ticket cache keys
  ticket: (id) => `ticket:${id}`,
  ticketsByEvent: (eventId) => `tickets:event:${eventId}`,
  ticketAvailability: (eventId, ticketTypeId) => `availability:${eventId}:${ticketTypeId}`,
  
  // Venue cache keys
  venue: (id) => `venue:${id}`,
  venueList: () => `venues:all`,
  
  // Theme cache keys
  theme: (id) => `theme:${id}`,
  themesByCategory: (category) => `themes:category:${category}`,
  
  // Search cache keys
  searchResults: (query, filters = {}) => `search:${query}:${JSON.stringify(filters)}`,
  searchSuggestions: (query) => `suggestions:${query}`,
  trendingSearches: () => `trending:searches`,
  
  // Analytics cache keys
  platformStats: () => `analytics:platform`,
  organizerStats: (organizerId) => `analytics:organizer:${organizerId}`,
  
  // Session cache keys
  session: (sessionId) => `session:${sessionId}`,
  otp: (phone) => `otp:${phone}`,
  resetToken: (token) => `reset:${token}`,
  
  // Rate limiting keys
  rateLimit: (identifier, endpoint) => `rate:${identifier}:${endpoint}`,
  
  // Real-time data keys
  activeUsers: () => `active:users`,
  liveEventViews: (eventId) => `live:views:${eventId}`,
  
  // Configuration cache keys
  config: (key) => `config:${key}`,
  settings: () => `settings:platform`
};

// Cache middleware
export const cacheMiddleware = (keyGenerator, ttl = 3600) => {
  return async (req, res, next) => {
    if (!isReady) {
      return next();
    }

    const key = typeof keyGenerator === 'function' ? keyGenerator(req) : keyGenerator;
    
    try {
      const cached = await cache.get(key);
      if (cached) {
        logger.debug(`Cache hit: ${key}`);
        return res.json(cached);
      }
    } catch (error) {
      logger.error('Cache middleware error:', error);
    }

    // Store original json method
    const originalJson = res.json;
    
    // Override json method to cache the response
    res.json = function(data) {
      // Only cache successful responses
      if (res.statusCode === 200) {
        cache.set(key, data, ttl).catch(error => {
          logger.error('Failed to cache response:', error);
        });
      }
      
      // Call original json method
      return originalJson.call(this, data);
    };

    next();
  };
};

// Clear cache patterns
export const clearCache = {
  // Clear all event-related cache
  async event(eventId) {
    await cache.delPattern(`event:${eventId}*`);
    await cache.delPattern(`*:event:${eventId}*`);
  },

  // Clear all user-related cache
  async user(userId) {
    await cache.delPattern(`user:${userId}*`);
    await cache.delPattern(`*:user:${userId}*`);
  },

  // Clear all order-related cache
  async order(orderId) {
    await cache.delPattern(`order:${orderId}*`);
  },

  // Clear search cache
  async search() {
    await cache.delPattern('search:*');
    await cache.delPattern('suggestions:*');
    await cache.del(cacheKeys.trendingSearches());
  },

  // Clear all cache
  async all() {
    if (!isReady) return false;
    
    try {
      await redisClient.flushdb();
      logger.info('All cache cleared');
      return true;
    } catch (error) {
      logger.error('Failed to clear all cache:', error);
      return false;
    }
  }
};

// Session store for express-session
export const createSessionStore = async () => {
  const RedisStore = (await import('connect-redis')).default;
  
  return new RedisStore({
    client: redisClient,
    prefix: 'sess:',
    ttl: 86400, // 1 day
    disableTouch: false
  });
};

// Rate limiting store
export const createRateLimitStore = () => {
  return {
    async incr(key) {
      const current = await cache.incr(key);
      await cache.expire(key, 900); // 15 minutes
      return current;
    },
    
    async decrement(key) {
      return await redisClient.decr(key);
    },
    
    async resetKey(key) {
      return await cache.del(key);
    }
  };
};

// Pub/Sub functionality
export const pubsub = {
  publisher: null,
  subscriber: null,
  
  async initialize() {
    this.publisher = redisClient.duplicate();
    this.subscriber = redisClient.duplicate();
    
    await this.publisher.connect();
    await this.subscriber.connect();
    
    logger.info('Redis Pub/Sub initialized');
  },
  
  async publish(channel, message) {
    if (!this.publisher) await this.initialize();
    
    const data = JSON.stringify(message);
    await this.publisher.publish(channel, data);
    logger.debug(`Published to ${channel}`);
  },
  
  async subscribe(channel, callback) {
    if (!this.subscriber) await this.initialize();
    
    await this.subscriber.subscribe(channel);
    
    this.subscriber.on('message', (receivedChannel, message) => {
      if (receivedChannel === channel) {
        const data = JSON.parse(message);
        callback(data);
      }
    });
    
    logger.debug(`Subscribed to ${channel}`);
  },
  
  async unsubscribe(channel) {
    if (!this.subscriber) return;
    
    await this.subscriber.unsubscribe(channel);
    logger.debug(`Unsubscribed from ${channel}`);
  }
};

// Close Redis connections
export const closeRedis = async () => {
  if (redisClient) {
    await redisClient.quit();
    logger.info('Redis client connection closed');
  }
  
  if (pubsub.publisher) {
    await pubsub.publisher.quit();
  }
  
  if (pubsub.subscriber) {
    await pubsub.subscriber.quit();
  }
};

export default {
  initializeRedis,
  getRedisClient,
  isRedisReady,
  cache,
  cacheKeys,
  cacheMiddleware,
  clearCache,
  createSessionStore,
  createRateLimitStore,
  pubsub,
  closeRedis
};