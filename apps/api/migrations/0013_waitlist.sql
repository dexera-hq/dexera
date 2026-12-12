-- People who asked on the landing page to hear when Dexera opens. The address is kept as typed
-- (lowercased), unlike codes and tokens, because it is read again to invite them. An address is
-- listed once, and nothing joins it to an account.
CREATE TABLE waitlist (
  email TEXT PRIMARY KEY,
  -- Keyed digest of the visitor's network, counted by the limit on sign-ups and nothing else.
  client_digest TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX waitlist_client_created ON waitlist (client_digest, created_at);
