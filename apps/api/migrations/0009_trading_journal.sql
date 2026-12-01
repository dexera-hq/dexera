-- Private reviews of closed trades. Disconnecting a wallet also erases its journal.
CREATE UNIQUE INDEX wallets_id_owner ON wallets (id, owner_id);
CREATE TABLE trade_journal (
  owner_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  wallet_id TEXT NOT NULL,
  trade_number INTEGER NOT NULL CHECK (trade_number > 0),
  version TEXT NOT NULL,
  notes TEXT NOT NULL,
  tags TEXT NOT NULL CHECK (json_valid(tags)),
  trade TEXT NOT NULL CHECK (json_valid(trade)),
  recorded_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (wallet_id, trade_number),
  FOREIGN KEY (wallet_id, owner_id) REFERENCES wallets (id, owner_id) ON DELETE CASCADE
);
CREATE INDEX trade_journal_owner_updated ON trade_journal (owner_id, updated_at DESC, wallet_id, trade_number);
