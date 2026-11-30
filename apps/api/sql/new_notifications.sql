SELECT id, kind, alert_id, instrument, metric, condition, level, value, message,
  room_id, message_id, author_name, author_avatar, room_name, excerpt, created_at, read_at
FROM notifications
WHERE owner_id = ?1 AND id > ?2 AND kind IN (SELECT value FROM json_each(?4))
ORDER BY id LIMIT ?3
