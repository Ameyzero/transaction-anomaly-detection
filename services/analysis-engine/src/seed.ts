import { redis, WATCHLIST_KEY } from "./redis.js";

/**
 * Populate the cached risk watchlist with mock flagged accounts.
 * In a real system this would sync from a sanctions / fraud feed.
 */
async function seed() {
  const flagged: string[] = [];
  for (let i = 1; i <= 500; i++) {
    // e.g. RISK-0001 .. RISK-0500
    flagged.push(`RISK-${String(i).padStart(4, "0")}`);
  }

  await redis.del(WATCHLIST_KEY);
  await redis.sadd(WATCHLIST_KEY, ...flagged);

  const count = await redis.scard(WATCHLIST_KEY);
  console.log(JSON.stringify({ level: "info", msg: "watchlist seeded", accounts: count }));

  await redis.quit();
  process.exit(0);
}

seed().catch((err) => {
  console.error(JSON.stringify({ level: "fatal", msg: "seed failed", error: err.message }));
  process.exit(1);
});
