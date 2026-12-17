import { connectRabbit, consume, closeRabbit } from "./rabbit.js";
import { waitForDb, insertTransaction, insertAlerts, pool, type AlertRow } from "./db.js";
import { analyze, type Txn } from "./rules.js";
import { redis } from "./redis.js";

async function main() {
  await waitForDb();
  await connectRabbit();

  consume(async (msg) => {
    const raw = msg.content.toString();
    const txn = JSON.parse(raw) as Txn;

    // 1. Run the detection rules against Redis-cached history.
    const { riskScore, findings } = await analyze(txn);

    // 2. Persist the transaction (returns its DB id).
    const txnId = await insertTransaction({
      trackingId: txn.trackingId,
      sourceAccount: txn.sourceAccount,
      destinationAccount: txn.destinationAccount,
      amount: txn.amount,
      targetNetwork: txn.targetNetwork,
      riskScore,
    });

    // 3. Persist any alerts.
    if (findings.length > 0) {
      const alertRows: AlertRow[] = findings.map((f) => ({
        transactionId: txnId,
        trackingId: txn.trackingId,
        ruleCode: f.ruleCode,
        severity: f.severity,
        details: f.details,
      }));
      await insertAlerts(alertRows);
    }

    // 4. Emit ONE structured JSON telemetry line to stdout. A SIEM / security
    //    monitor tails this and reacts to `alertCount > 0` or high riskScore.
    console.log(
      JSON.stringify({
        level: findings.length > 0 ? "alert" : "info",
        event: "transaction.analysed",
        trackingId: txn.trackingId,
        transactionId: txnId,
        sourceAccount: txn.sourceAccount,
        destinationAccount: txn.destinationAccount,
        amount: txn.amount,
        targetNetwork: txn.targetNetwork,
        riskScore,
        alertCount: findings.length,
        rules: findings.map((f) => f.ruleCode),
        findings,
        ts: new Date().toISOString(),
      }),
    );
  });

  console.log(JSON.stringify({ level: "info", msg: "analysis engine running" }));

  const shutdown = async () => {
    console.log(JSON.stringify({ level: "info", msg: "shutting down engine" }));
    await closeRabbit();
    await pool.end();
    await redis.quit();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(JSON.stringify({ level: "fatal", msg: "engine failed to start", error: err.message }));
  process.exit(1);
});
