-- Roles, room moderation, reports, blocks and the audit log (ADR 0017). Times are Unix
-- milliseconds. Everything is additive, so the previous Worker keeps running on it: it knows no
-- role, timeout, removal or block, and someone shut out of a private room has no member row, so it
-- does not let them back in without the password.

-- NULL for members; `moderator` or `admin` for platform staff. Only an admin, or the operator
-- command (docs/engineering/moderation.md), sets it.
ALTER TABLE accounts ADD COLUMN staff_role TEXT CHECK (staff_role IN ('moderator', 'admin'));
-- Kept out of taking part in any room until then, and the rank of who decided it.
ALTER TABLE accounts ADD COLUMN chat_suspended_until INTEGER;
ALTER TABLE accounts ADD COLUMN chat_suspended_rank INTEGER;
CREATE INDEX accounts_staff ON accounts (staff_role) WHERE staff_role IS NOT NULL;

-- What a room holds about a person beyond membership. No row means nothing special. `shut_out` is
-- `removed` or `banned`; ranks are those of whoever decided, so nobody below them can lift it.
-- `left_at` is set by leaving a public room, which needs no membership.
CREATE TABLE chat_standings (
  room_id TEXT NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  moderator INTEGER NOT NULL DEFAULT 0,
  timed_out_until INTEGER,
  timed_out_rank INTEGER,
  shut_out TEXT CHECK (shut_out IN ('removed', 'banned')),
  shut_out_rank INTEGER,
  left_at INTEGER,
  PRIMARY KEY (room_id, account_id)
) WITHOUT ROWID;

-- Who did what to whom, why and when. Nothing in it references another table, so it outlives what
-- it names. `id` also claims the action: its other statements run only once this row is stored.
CREATE TABLE chat_audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  action TEXT NOT NULL,
  -- What the actor acted as: `owner`, `moderator`, `staff_moderator`, `admin` or `operator`.
  authority TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT,
  target_id TEXT,
  target_name TEXT,
  room_id TEXT,
  room_name TEXT,
  room_private INTEGER,
  message_id INTEGER,
  report_id INTEGER,
  reason TEXT,
  until_at INTEGER,
  detail TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX chat_audit_room ON chat_audit (room_id, seq);
CREATE INDEX chat_audit_report ON chat_audit (report_id) WHERE report_id IS NOT NULL;
CREATE TRIGGER chat_audit_no_update BEFORE UPDATE ON chat_audit
BEGIN
  SELECT RAISE(ABORT, 'the audit log is append-only');
END;
-- Kept for a year (`moderation::AUDIT_RETENTION`); the daily cron deletes what is older.
CREATE TRIGGER chat_audit_no_delete BEFORE DELETE ON chat_audit
WHEN OLD.created_at > (unixepoch() - 365 * 24 * 60 * 60) * 1000
BEGIN
  SELECT RAISE(ABORT, 'the audit log is append-only');
END;

-- Reports, one row for each thing reported while open, with a copy of what was reported: deleting
-- or editing it does not destroy the evidence. Nothing references other tables for the same
-- reason. `subject` is `message:<id>`, `person:<id>` or `room:<id>`. The daily cron deletes a
-- report 90 days after it was closed, or a year after it was made.
CREATE TABLE chat_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject TEXT NOT NULL,
  kind TEXT NOT NULL,
  room_id TEXT,
  room_name TEXT,
  room_private INTEGER NOT NULL DEFAULT 0,
  message_id INTEGER,
  person_id TEXT,
  person_name TEXT,
  body TEXT,
  sent_at INTEGER,
  status TEXT NOT NULL,
  reports INTEGER NOT NULL DEFAULT 1,
  handled_by TEXT,
  handled_at INTEGER,
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX chat_reports_open ON chat_reports (subject) WHERE status = 'open';
CREATE INDEX chat_reports_message ON chat_reports (message_id) WHERE message_id IS NOT NULL AND status = 'open';
CREATE INDEX chat_reports_room ON chat_reports (room_id, id) WHERE room_id IS NOT NULL;
CREATE INDEX chat_reports_status ON chat_reports (status, id);

-- Who reported it, and what they said. Never shown to the reported person or the room.
CREATE TABLE chat_reporters (
  report_id INTEGER NOT NULL REFERENCES chat_reports (id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (report_id, account_id)
) WITHOUT ROWID;
CREATE INDEX chat_reporters_account_created ON chat_reporters (account_id, created_at);

-- People someone blocked. Only the owner ever learns of it.
CREATE TABLE chat_blocks (
  owner_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, blocked_id)
) WITHOUT ROWID;
