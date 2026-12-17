# Transaction Anomaly-Detection Simulator

An event-driven pipeline that ingests mock banking transactions, runs them
through a real-time detection engine, and emits structured telemetry for a
security-monitoring tool to consume.

```
 cURL/Postman ──► Ingestion (Express) ──► RabbitMQ ──► Analysis Engine ──► Postgres
                                                          │  ▲
                                                          ▼  │
                                                        Redis (rolling history + risk list)
                                                          │
                                                          ▼
                                                stdout JSON telemetry ──► your SIEM
```

## Run it

```bash
docker-compose up --build
```

Wait until you see `analysis engine running` and `ingestion service listening`.

- **Live dashboard: http://localhost:3000**  ← open this in your browser for the demo
- RabbitMQ UI: http://localhost:15672  (guest / guest)
- Ingestion API: http://localhost:3000/api/v1/transactions/ingest

## The dashboard

Open http://localhost:3000 and leave it up. It polls the database every 2
seconds and shows live counters, a colour-coded transaction stream (new rows
flash cyan), and an active-alerts panel. Fire the test commands below in a
terminal and watch them appear. If the backend isn't reachable it falls back to
a clearly-labelled DEMO MODE so you can still see the layout.

## Send a transaction

```bash
curl -X POST http://localhost:3000/api/v1/transactions/ingest \
  -H "Content-Type: application/json" \
  -d '{"amount": 4200.00, "sourceAccount": "ACC-1001", "destinationAccount": "ACC-2002", "targetNetwork": "SWIFT"}'
```

Response:
```json
{ "status": "accepted", "trackingId": "…" }
```

Watch the `analysis-engine` container logs — you'll see one JSON line per
transaction with a `riskScore` and any `findings`.

## Trigger the detectors

**Structuring** — fire several transfers just under the 10k threshold from the
same source:
```bash
for i in 1 2 3 4; do
  curl -s -X POST http://localhost:3000/api/v1/transactions/ingest \
    -H "Content-Type: application/json" \
    -d '{"amount": 9200, "sourceAccount": "ACC-9999", "destinationAccount": "ACC-'$i'", "targetNetwork": "ACH"}';
done
```

**Watchlist hit** — send to a seeded risk account (`RISK-0001` … `RISK-0500`):
```bash
curl -X POST http://localhost:3000/api/v1/transactions/ingest \
  -H "Content-Type: application/json" \
  -d '{"amount": 500, "sourceAccount": "ACC-1001", "destinationAccount": "RISK-0007", "targetNetwork": "SWIFT"}'
```

## Inspect stored results

```bash
docker exec -it sim_postgres psql -U sim -d ledger -c "SELECT rule_code, severity, source_account FROM alerts JOIN transactions ON transactions.id = alerts.transaction_id ORDER BY alerts.created_at DESC LIMIT 20;"
```

## Detection rules (services/analysis-engine/src/rules.ts)

| Rule          | Fires when …                                                            |
|---------------|-------------------------------------------------------------------------|
| STRUCTURING   | ≥N transfers land in the 80–100% band below the reporting threshold      |
| FANOUT        | one source hits ≥N distinct destinations inside the window               |
| VELOCITY      | one source exceeds N transactions inside the window                      |
| WATCHLIST_HIT | source or destination is on the cached risk list                        |

All thresholds are env-configurable in `docker-compose.yml`.
