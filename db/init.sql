-- =============================================================================
-- init.sql — runs automatically the first time the Postgres container boots.
-- =============================================================================

-- Lets Postgres generate UUIDs for us (gen_random_uuid()).
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- Every transaction the engine processes lands here (its permanent record).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS transactions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tracking_id         UUID NOT NULL,               -- id assigned by the gateway
    source_account      VARCHAR(64) NOT NULL,
    destination_account VARCHAR(64) NOT NULL,
    amount              DECIMAL(14,2) NOT NULL CHECK (amount > 0),
    target_network      VARCHAR(64) NOT NULL,
    risk_score          INT NOT NULL DEFAULT 0,      -- 0-100, computed by the engine
    processed_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_txn_source     ON transactions (source_account);
CREATE INDEX IF NOT EXISTS idx_txn_tracking   ON transactions (tracking_id);
CREATE INDEX IF NOT EXISTS idx_txn_processed  ON transactions (processed_at);

-- -----------------------------------------------------------------------------
-- One row per rule that fired for a transaction. A single transaction can
-- raise several alerts, so this is a separate table linked back by FK.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS alerts (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    tracking_id    UUID NOT NULL,
    rule_code      VARCHAR(48) NOT NULL,   -- e.g. STRUCTURING, FANOUT, VELOCITY
    severity       VARCHAR(16) NOT NULL,   -- LOW / MEDIUM / HIGH
    details        JSONB NOT NULL,         -- structured evidence for the SOC tool
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_alert_txn      ON alerts (transaction_id);
CREATE INDEX IF NOT EXISTS idx_alert_rule     ON alerts (rule_code);
CREATE INDEX IF NOT EXISTS idx_alert_created  ON alerts (created_at);

-- Handy view: recent high-severity alerts joined to their transaction.
CREATE OR REPLACE VIEW recent_high_alerts AS
SELECT a.created_at, a.rule_code, a.severity, t.source_account,
       t.destination_account, t.amount, a.details
FROM   alerts a
JOIN   transactions t ON t.id = a.transaction_id
WHERE  a.severity = 'HIGH'
ORDER BY a.created_at DESC;
