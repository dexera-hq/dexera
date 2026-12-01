-- What was read for each wallet, as one document (wallets::ledger). Deleted with its wallet, which
-- is deleted with its account. Raw fills are never stored.
CREATE TABLE wallet_ledgers (
  wallet_id TEXT PRIMARY KEY REFERENCES wallets (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  body TEXT NOT NULL
);

-- Steps each account took since `since`, which bounds the rows syncing can write in a day.
CREATE TABLE wallet_steps (
  owner_id TEXT PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  since INTEGER NOT NULL,
  steps INTEGER NOT NULL
);
