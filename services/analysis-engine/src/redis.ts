import Redis from "ioredis";

const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";

// ioredis auto-reconnects and queues commands while offline, so a single
// shared client is all we need.
export const redis = new Redis(REDIS_URL, {
  maxRetriesPerRequest: null,
  retryStrategy: (times) => Math.min(times * 200, 2000),
});

redis.on("connect", () => console.log(JSON.stringify({ level: "info", msg: "connected to redis" })));
redis.on("error", (err) => console.error(JSON.stringify({ level: "error", msg: "redis error", error: err.message })));

// --- Key helpers -------------------------------------------------------------
// A sorted set per source account holding recent activity, scored by timestamp.
export const activityKey = (account: string) => `activity:${account}`;
// A sorted set per source account tracking distinct destinations recently used.
export const destinationsKey = (account: string) => `destinations:${account}`;
// The cached risk watchlist (a Redis SET of flagged account ids).
export const WATCHLIST_KEY = "watchlist:accounts";
