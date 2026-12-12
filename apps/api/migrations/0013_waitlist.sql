-- People who asked on the landing page to hear when Dexera opens. The address is kept as typed
-- (lowercased), unlike codes and tokens, because it is read again to invite them. An address is
-- listed once, and nothing joins it to an account or to the network that sent it.
CREATE TABLE waitlist (
  email TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

-- One row per request to join from a known network, whether or not its address was new, so the
-- limit on sign-ups counts requests and what is left of it says nothing about who is listed.
-- Rows older than the limit's window are deleted by the daily cleanup.
CREATE TABLE waitlist_attempts (
  id TEXT PRIMARY KEY,
  -- Keyed digest of the visitor's network.
  client_digest TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX waitlist_attempts_client_created ON waitlist_attempts (client_digest, created_at);
