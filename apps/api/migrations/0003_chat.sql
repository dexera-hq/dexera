-- Chat rooms between people: messages, replies, reactions and who is typing. Times are Unix
-- milliseconds. Authors appear under their account's username and picture (0002).

-- A room is private when it has a password digest (keyed, bound to the room id). Names are
-- unique by their lowercase key across public and private rooms.
CREATE TABLE chat_rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  password_digest TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX chat_rooms_owner ON chat_rooms (owner_id);

-- People who joined a private room with its password. Owners need no row.
CREATE TABLE chat_members (
  room_id TEXT NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, account_id)
);
CREATE INDEX chat_members_account ON chat_members (account_id);

-- Ids only increase, so clients page a room's history by id. Every change to a message (its
-- post, an edit, a reaction, its deletion) gives it the room's next revision, so streams send
-- changes by revision. A deleted message keeps its row, with an empty body, so streams can tell
-- clients it went.
CREATE TABLE chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  edited_at INTEGER,
  deleted_at INTEGER,
  reply_to INTEGER REFERENCES chat_messages (id) ON DELETE SET NULL
);
CREATE INDEX chat_messages_room ON chat_messages (room_id, id);
CREATE INDEX chat_messages_room_revision ON chat_messages (room_id, revision);
CREATE INDEX chat_messages_author_created ON chat_messages (author_id, created_at);

-- One row per person, message and reaction kind.
CREATE TABLE chat_reactions (
  message_id INTEGER NOT NULL REFERENCES chat_messages (id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  reaction TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, account_id, reaction)
);

-- Someone is typing in a room from `since_at` until `until_at`; clients renew `until_at` while
-- they type, and `since_at` keeps the order people are listed in.
CREATE TABLE chat_typing (
  room_id TEXT NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  since_at INTEGER NOT NULL,
  until_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, account_id)
);

-- Lookups of a room by name (joining, or creating a room whose name may be taken), for the
-- per-account limit, and password checks against a private room (`room_id` set), for the
-- per-room limit. The daily cron removes old rows.
CREATE TABLE chat_join_attempts (
  account_id TEXT NOT NULL,
  room_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX chat_join_attempts_account_created ON chat_join_attempts (account_id, created_at);
CREATE INDEX chat_join_attempts_room_created ON chat_join_attempts (room_id, created_at);

-- Local development only (`CHAT_SIMULATION=mock`): how far each simulated room has been
-- played, and the claim of the request that last advanced it, so two requests never write the
-- same simulated messages.
CREATE TABLE chat_simulation (
  room_id TEXT PRIMARY KEY REFERENCES chat_rooms (id) ON DELETE CASCADE,
  until_at INTEGER NOT NULL,
  claim TEXT NOT NULL
);
