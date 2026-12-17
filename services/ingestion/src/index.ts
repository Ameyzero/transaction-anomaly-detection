import express, { type Request, type Response } from "express";
import { v4 as uuidv4 } from "uuid";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectRabbit, publish, closeRabbit } from "./rabbit.js";
import { TransactionSchema } from "./validation.js";
import { waitForDb, getStats, getRecentTransactions, getRecentAlerts } from "./readdb.js";

const PORT = Number(process.env.PORT ?? 3000);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  await connectRabbit();
  await waitForDb(); // for the dashboard's read queries

  const app = express();
  app.use(express.json());

  // Serve the dashboard (static files live in src/public).
  app.use(express.static(path.join(__dirname, "public")));
  app.get("/", (_req: Request, res: Response) => {
    res.redirect("/dashboard.html");
  });

  // Simple health probe.
  app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok", service: "ingestion" });
  });

  // -------- Dashboard read endpoints (query Postgres) --------
  app.get("/api/v1/stats", async (_req: Request, res: Response) => {
    try {
      res.json(await getStats());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(503).json({ error: "stats unavailable", detail: msg });
    }
  });

  app.get("/api/v1/transactions", async (req: Request, res: Response) => {
    try {
      const limit = Math.min(Number(req.query.limit ?? 25), 100);
      res.json(await getRecentTransactions(limit));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(503).json({ error: "transactions unavailable", detail: msg });
    }
  });

  app.get("/api/v1/alerts", async (req: Request, res: Response) => {
    try {
      const limit = Math.min(Number(req.query.limit ?? 20), 100);
      res.json(await getRecentAlerts(limit));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(503).json({ error: "alerts unavailable", detail: msg });
    }
  });

  // Main endpoint. Accepts a transaction, validates, publishes to RabbitMQ.
  app.post("/api/v1/transactions/ingest", (req: Request, res: Response) => {
    // 1. Validate the body against our schema.
    const parsed = TransactionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid payload",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }

    // 2. Assign a tracking id so we can follow this txn through the pipeline.
    const trackingId = uuidv4();
    const message = { trackingId, ...parsed.data, ingestedAt: new Date().toISOString() };

    // 3. Publish. Routing key = the target network, so you could later route
    //    different networks to different queues.
    try {
      const ok = publish(`network.${parsed.data.targetNetwork}`, message);
      if (!ok) {
        // Broker's internal buffer is full — tell the caller to back off.
        return res.status(503).json({ error: "Broker busy, retry shortly", trackingId });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(JSON.stringify({ level: "error", msg: "publish failed", error: msg, trackingId }));
      return res.status(502).json({ error: "Failed to enqueue transaction", trackingId });
    }

    console.log(JSON.stringify({ level: "info", msg: "transaction accepted", trackingId, amount: parsed.data.amount }));
    return res.status(202).json({ status: "accepted", trackingId });
  });

  const server = app.listen(PORT, () => {
    console.log(JSON.stringify({ level: "info", msg: "ingestion service listening", port: PORT }));
  });

  // Graceful shutdown so we don't drop the Rabbit connection abruptly.
  const shutdown = async () => {
    console.log(JSON.stringify({ level: "info", msg: "shutting down ingestion" }));
    server.close();
    await closeRabbit();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(JSON.stringify({ level: "fatal", msg: "ingestion failed to start", error: err.message }));
  process.exit(1);
});
