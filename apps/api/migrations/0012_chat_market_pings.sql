-- Token pings stored on a chat message as a JSON array of snapshots taken when the message was
-- posted (or edited): `[{"instrument":"BTC-PERP","price":94250.5,"change_24h":0.024}]`.
-- Null when a message pings no market. Kept on the message row so reading a room's messages
-- reads no extra rows.
ALTER TABLE chat_messages ADD COLUMN pings TEXT;
