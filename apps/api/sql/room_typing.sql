SELECT chat_typing.account_id AS account_id, accounts.username AS username, since_at
FROM chat_typing INDEXED BY chat_typing_room_until
LEFT JOIN accounts ON accounts.id = chat_typing.account_id
WHERE room_id = ?1 AND account_id != ?2 AND until_at > ?3
LIMIT ?4
