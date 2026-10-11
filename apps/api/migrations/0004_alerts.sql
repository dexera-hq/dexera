-- Alerts on market values, and notifications of every kind: an alert's trigger or a chat message
-- that mentions the person. Times are Unix milliseconds; enums are stored as their wire names
-- (`alerts::AlertMetric`, `notifications::store::NotificationKind` and the others).

-- An alert's definition, then its evaluation state: `side` is where the value was last seen
-- relative to `level`, and every change moves `revision` on, so a stream writes only the state
-- it read. `claim` names the write a notification belongs to.
CREATE TABLE alerts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  instrument TEXT NOT NULL,
  metric TEXT NOT NULL,
  condition TEXT NOT NULL,
  level REAL NOT NULL,
  frequency TEXT NOT NULL,
  expires_at INTEGER,
  message TEXT,
  status TEXT NOT NULL,
  side TEXT,
  trigger_count INTEGER NOT NULL DEFAULT 0,
  last_triggered_at INTEGER,
  last_value REAL,
  revision INTEGER NOT NULL DEFAULT 0,
  claim TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX alerts_owner_created ON alerts (owner_id, created_at);

-- Notifications of every kind in one table, so the notification center and the alert stream
-- read one sequence of ids. `kind` is `alert` or `mention`; the columns of the other kind are
-- null. Each copies what it describes when it is written, so it reads the same after that
-- changes: an alert's definition and the value that triggered it, or the room's name, the
-- author's name and picture and the message's start. A deleted alert leaves its notifications
-- without it; a deleted message (`chat::delete_message`) or room takes its mentions with it. Ids
-- only increase, so streams send those after the last one seen. The daily cron deletes rows past
-- their retention.
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  alert_id TEXT REFERENCES alerts (id) ON DELETE SET NULL,
  instrument TEXT,
  metric TEXT,
  condition TEXT,
  level REAL,
  value REAL,
  message TEXT,
  room_id TEXT REFERENCES chat_rooms (id) ON DELETE CASCADE,
  message_id INTEGER REFERENCES chat_messages (id) ON DELETE CASCADE,
  author_name TEXT,
  author_avatar TEXT,
  room_name TEXT,
  excerpt TEXT,
  created_at INTEGER NOT NULL,
  read_at INTEGER
);
CREATE INDEX notifications_owner ON notifications (owner_id, id);
CREATE INDEX notifications_alert ON notifications (alert_id);
CREATE INDEX notifications_room ON notifications (room_id);
CREATE INDEX notifications_message ON notifications (message_id);
CREATE INDEX notifications_created ON notifications (created_at);
