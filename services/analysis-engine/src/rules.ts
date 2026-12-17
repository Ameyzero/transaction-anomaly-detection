import { redis, activityKey, destinationsKey, WATCHLIST_KEY } from "./redis.js";

// --- Tunables (set in docker-compose env) ------------------------------------
const REPORTING_THRESHOLD = Number(process.env.REPORTING_THRESHOLD ?? 10000);
const WINDOW_SECONDS = Number(process.env.WINDOW_SECONDS ?? 3600);
const STRUCTURING_MIN_COUNT = Number(process.env.STRUCTURING_MIN_COUNT ?? 3);
const FANOUT_MIN_DESTINATIONS = Number(process.env.FANOUT_MIN_DESTINATIONS ?? 8);
const VELOCITY_MAX_TXNS = Number(process.env.VELOCITY_MAX_TXNS ?? 15);

// "Just below the reporting line" band: 80%-100% of the threshold.
const BAND_LOW = REPORTING_THRESHOLD * 0.8;

export interface Txn {
  trackingId: string;
  sourceAccount: string;
  destinationAccount: string;
  amount: number;
  targetNetwork: string;
}

export interface Finding {
  ruleCode: "STRUCTURING" | "FANOUT" | "VELOCITY" | "WATCHLIST_HIT";
  severity: "LOW" | "MEDIUM" | "HIGH";
  details: Record<string, unknown>;
}

export interface Analysis {
  riskScore: number; // 0-100
  findings: Finding[];
}

/**
 * Update the rolling per-account window in Redis and run every detection rule.
 * Returns the findings plus an aggregate risk score.
 *
 * This is a *detector*: it observes transactions and raises alerts on the
 * classic red-flag patterns AML/fraud teams look for. It never moves money.
 */
export async function analyze(txn: Txn): Promise<Analysis> {
  const now = Date.now();
  const windowStart = now - WINDOW_SECONDS * 1000;
  const findings: Finding[] = [];

  const actKey = activityKey(txn.sourceAccount);
  const destKey = destinationsKey(txn.sourceAccount);

  // 1. Record this txn in the rolling window and drop anything too old.
  //    Member format: "<trackingId>:<amount>" scored by timestamp.
  await redis.zadd(actKey, now, `${txn.trackingId}:${txn.amount}`);
  await redis.zremrangebyscore(actKey, 0, windowStart);
  await redis.expire(actKey, WINDOW_SECONDS * 2);

  await redis.zadd(destKey, now, txn.destinationAccount);
  await redis.zremrangebyscore(destKey, 0, windowStart);
  await redis.expire(destKey, WINDOW_SECONDS * 2);

  // Pull the current window back out to reason over it.
  const windowMembers = await redis.zrange(actKey, 0, -1);
  const amounts = windowMembers.map((m) => Number(m.split(":")[1])).filter((n) => !Number.isNaN(n));
  const destinations = await redis.zrange(destKey, 0, -1);
  const distinctDestinations = new Set(destinations);

  // --- Rule 1: STRUCTURING -------------------------------------------------
  // Several transfers clustered just under the reporting threshold in the
  // window — the signature of splitting a big sum to stay under the radar.
  const justUnder = amounts.filter((a) => a >= BAND_LOW && a < REPORTING_THRESHOLD);
  if (justUnder.length >= STRUCTURING_MIN_COUNT) {
    const total = justUnder.reduce((s, a) => s + a, 0);
    findings.push({
      ruleCode: "STRUCTURING",
      severity: total >= REPORTING_THRESHOLD ? "HIGH" : "MEDIUM",
      details: {
        transactionsJustUnderThreshold: justUnder.length,
        band: [BAND_LOW, REPORTING_THRESHOLD],
        aggregatedAmount: total,
        windowSeconds: WINDOW_SECONDS,
      },
    });
  }

  // --- Rule 2: FANOUT ------------------------------------------------------
  // One source spraying money to many distinct destinations quickly — the
  // "layering" pattern used to break an audit trail.
  if (distinctDestinations.size >= FANOUT_MIN_DESTINATIONS) {
    findings.push({
      ruleCode: "FANOUT",
      severity: distinctDestinations.size >= FANOUT_MIN_DESTINATIONS * 2 ? "HIGH" : "MEDIUM",
      details: {
        distinctDestinations: distinctDestinations.size,
        threshold: FANOUT_MIN_DESTINATIONS,
        windowSeconds: WINDOW_SECONDS,
      },
    });
  }

  // --- Rule 3: VELOCITY ----------------------------------------------------
  // Unusually high transaction count for one account in the window.
  if (amounts.length > VELOCITY_MAX_TXNS) {
    findings.push({
      ruleCode: "VELOCITY",
      severity: "LOW",
      details: { transactionsInWindow: amounts.length, threshold: VELOCITY_MAX_TXNS },
    });
  }

  // --- Rule 4: WATCHLIST_HIT ----------------------------------------------
  // Source or destination appears on our cached risk list.
  const [srcHit, dstHit] = await Promise.all([
    redis.sismember(WATCHLIST_KEY, txn.sourceAccount),
    redis.sismember(WATCHLIST_KEY, txn.destinationAccount),
  ]);
  if (srcHit || dstHit) {
    findings.push({
      ruleCode: "WATCHLIST_HIT",
      severity: "HIGH",
      details: { sourceFlagged: Boolean(srcHit), destinationFlagged: Boolean(dstHit) },
    });
  }

  // Aggregate risk score: weight each severity and cap at 100.
  const weight = { LOW: 10, MEDIUM: 30, HIGH: 50 } as const;
  const riskScore = Math.min(100, findings.reduce((s, f) => s + weight[f.severity], 0));

  return { riskScore, findings };
}
