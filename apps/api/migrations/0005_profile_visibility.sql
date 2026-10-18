-- Profile sharing is opt-in for both existing and new accounts.
ALTER TABLE accounts ADD COLUMN profile_public INTEGER NOT NULL DEFAULT 0
  CHECK (profile_public IN (0, 1));
