import pg from "pg";

const { Pool } = pg;

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://sim:simpass@localhost:5432/ledger";

export const pool = new Pool({ connectionString: DATABASE_URL });

/** Wait for Postgres to accept connections (it boots in parallel with us). */
export async function waitForDb(retries = 10, delayMs = 3000): Promise<void> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await pool.query("SELECT 1");
      console.log(JSON.stringify({ level: "info", msg: "connected to postgres" }));
      return;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(JSON.stringify({ level: "warn", msg: "postgres not ready, retrying", attempt, error: message }));
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error("Could not connect to Postgres after multiple attempts");
}

export interface TransactionRow {
  trackingId: string;
  sourceAccount: string;
  destinationAccount: string;
  amount: number;
  targetNetwork: string;
  riskScore: number;
}

/** Insert the transaction, returning the generated primary key (id). */
export async function insertTransaction(t: TransactionRow): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO transactions
       (tracking_id, source_account, destination_account, amount, target_network, risk_score)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [t.trackingId, t.sourceAccount, t.destinationAccount, t.amount, t.targetNetwork, t.riskScore],
  );
  return rows[0].id;
}

export interface AlertRow {
  transactionId: string;
  trackingId: string;
  ruleCode: string;
  severity: "LOW" | "MEDIUM" | "HIGH";
  details: Record<string, unknown>;
}

/** Insert all alerts for a transaction in one round-trip. */
export async function insertAlerts(alerts: AlertRow[]): Promise<void> {
  for (const a of alerts) {
    await pool.query(
      `INSERT INTO alerts (transaction_id, tracking_id, rule_code, severity, details)
       VALUES ($1, $2, $3, $4, $5)`,
      [a.transactionId, a.trackingId, a.ruleCode, a.severity, JSON.stringify(a.details)],
    );
  }
}
