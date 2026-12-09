-- D1 limits each row to 2 MB. Most ledgers still fit in their original row.
CREATE TABLE wallet_ledger_parts (
  wallet_id TEXT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  part INTEGER NOT NULL CHECK (part > 0),
  body TEXT NOT NULL,
  PRIMARY KEY (wallet_id, part)
) WITHOUT ROWID;

-- Only wallets already linked at rollout require an unattended backfill.
CREATE TABLE wallet_history_backfills (
  wallet_id TEXT PRIMARY KEY REFERENCES wallets(id) ON DELETE CASCADE,
  retry_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX wallet_history_backfills_due ON wallet_history_backfills(retry_at, wallet_id);
INSERT INTO wallet_history_backfills(wallet_id) SELECT id FROM wallets;
