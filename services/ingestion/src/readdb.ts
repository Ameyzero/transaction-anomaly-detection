import pg from "pg";

const { Pool } = pg;

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://sim:simpass@localhost:5432/ledger";

// The gateway uses this pool only for the dashboard's read-only queries.
export const readPool = new Pool({ connectionString: DATABASE_URL, max: 5 });

/** Wait for Postgres to be reachable (it boots in parallel with us). */
export async function waitForDb(retries = 15, delayMs = 3000): Promise<void> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await readPool.query("SELECT 1");
      console.log(JSON.stringify({ level: "info", msg: "gateway connected to postgres" }));
      return;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(JSON.stringify({ level: "warn", msg: "postgres not ready (dashboard), retrying", attempt, error: message }));
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  // Don't crash the gateway if the DB is slow — the dashboard just shows demo mode.
  console.warn(JSON.stringify({ level: "warn", msg: "gateway proceeding without postgres; dashboard will show demo mode until DB is up" }));
}

export async function getStats() {
  const { rows } = await readPool.query(
    `SELECT
       (SELECT COUNT(*)                    FROM transactions)                    AS total_transactions,
       (SELECT COALESCE(SUM(amount), 0)    FROM transactions)                    AS total_amount,
       (SELECT COUNT(*)                    FROM alerts)                          AS total_alerts,
       (SELECT COUNT(*)                    FROM alerts WHERE severity = 'HIGH')  AS high_alerts,
       (SELECT COALESCE(ROUND(AVG(risk_score)), 0) FROM transactions)           AS avg_risk`,
  );
  return rows[0];
}

export async function getRecentTransactions(limit: number) {
  const { rows } = await readPool.query(
    `SELECT tracking_id, source_account, destination_account, amount, target_network, risk_score, processed_at
     FROM transactions ORDER BY processed_at DESC LIMIT $1`,
    [limit],
  );
  return rows;
}

export async function getRecentAlerts(limit: number) {
  const { rows } = await readPool.query(
    `SELECT a.tracking_id, a.rule_code, a.severity, a.details, a.created_at,
            t.source_account, t.destination_account, t.amount
     FROM alerts a JOIN transactions t ON t.id = a.transaction_id
     ORDER BY a.created_at DESC LIMIT $1`,
    [limit],
  );
  return rows;
}
