SELECT COALESCE(MAX(revision), 0) AS revision FROM chat_messages WHERE room_id = ?1
