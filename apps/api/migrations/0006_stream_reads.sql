-- Open streams read one row a second when nothing happens, instead of everything they watch
-- (docs/plans/active/stream-reads.md).

-- Moves on with every change to the account's alerts and every notification it gets, in the
-- transaction of the change. The alert stream reads the rest only when this has moved. Writers of
-- alerts move it themselves: a trigger would inflate the change counts their results are read
-- from. Notifications are written by alerts, by chat and by the ingester, and nothing reads
-- their change counts, so a trigger moves it for them.
ALTER TABLE accounts ADD COLUMN alert_version INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER notifications_move_alert_version AFTER INSERT ON notifications
BEGIN
  UPDATE accounts SET alert_version = alert_version + 1 WHERE id = NEW.owner_id;
END;

-- Who is typing now, without reading the marks that ended and that only the daily cron removes.
CREATE INDEX chat_typing_room_until ON chat_typing (room_id, until_at);
