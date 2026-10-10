-- Sign up asks for a username and a password, and people may show a profile picture. Accounts
-- made by email code sign in before this have neither name nor password until they sign up
-- with their address. Times are Unix milliseconds.
ALTER TABLE accounts ADD COLUMN username TEXT;
-- The username in lowercase: usernames are unique ignoring case.
ALTER TABLE accounts ADD COLUMN username_key TEXT;
-- An Argon2id hash in the PHC string format, with its salt and parameters.
ALTER TABLE accounts ADD COLUMN password_hash TEXT;
-- The picture is in the PICTURES R2 bucket under `avatars/<avatar_id>`; a new upload gets a new
-- id, so a picture's id never changes what it shows.
ALTER TABLE accounts ADD COLUMN avatar_id TEXT;
CREATE UNIQUE INDEX accounts_username_key ON accounts (username_key);
CREATE UNIQUE INDEX accounts_avatar ON accounts (avatar_id);

-- Password sign-in attempts, for the limits per username or address and per client. Both are
-- keyed digests; the daily cron removes old rows.
CREATE TABLE password_attempts (
  login_digest TEXT NOT NULL,
  client_digest TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX password_attempts_login_created ON password_attempts (login_digest, created_at);
CREATE INDEX password_attempts_client_created ON password_attempts (client_digest, created_at);
CREATE INDEX password_attempts_created ON password_attempts (created_at);
