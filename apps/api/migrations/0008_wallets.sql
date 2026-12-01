-- Wallets linked to accounts, read-only (ADR 0018). An address may be linked to several accounts:
-- who holds it is private, so nothing looks one up across accounts and no index allows it.
CREATE TABLE wallets (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  address TEXT NOT NULL CHECK (length(address) = 42),
  name TEXT NOT NULL,
  linked_at INTEGER NOT NULL,
  verified_at INTEGER NOT NULL,
  UNIQUE (owner_id, address)
);

-- Messages waiting to be signed. Address and text are erased when one is used or replaced; the
-- row itself is counted by the limit and deleted by the daily cron.
CREATE TABLE wallet_challenges (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  address TEXT,
  message TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX wallet_challenges_owner_created ON wallet_challenges (owner_id, created_at);
CREATE INDEX wallet_challenges_created ON wallet_challenges (created_at);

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
