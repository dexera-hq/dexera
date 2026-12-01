//! The statements open streams and the ingester repeat, which decide what D1 bills, and the
//! column lists they share with the D1 adapter (`worker_entry`). They build outside the Worker, so
//! `plan::manifest` can export them: `tests/harness/stream-reads.test.mjs` counts the rows these
//! very statements read.

#![cfg_attr(
    not(target_arch = "wasm32"),
    allow(unused_macros, unused_imports, reason = "used by the D1 adapter")
)]

/// Columns of an alert as `AlertRow` reads them.
macro_rules! alert_columns {
    () => {
        "id, owner_id, instrument, metric, condition, level, frequency, expires_at, message, \
         status, side, trigger_count, last_triggered_at, last_value, revision, created_at, \
         updated_at"
    };
}

/// Columns of a notification as `NotificationRow` reads them.
macro_rules! notification_columns {
    () => {
        "id, kind, alert_id, instrument, metric, condition, level, value, message, \
         room_id, message_id, author_name, author_avatar, room_name, excerpt, created_at, read_at"
    };
}

/// Columns of a stored market as `MarketInstrumentRow` reads them. `market_syncs` shares none of
/// their names.
macro_rules! instrument_columns {
    () => {
        "id, coin, base, name, quote, kind, price_decimals, venue, position, listed, listed_at, \
         low_volume_since, delisted_at"
    };
}

/// Columns of a linked wallet as `WalletRow` reads them.
macro_rules! wallet_columns {
    () => {
        "id, address, name, linked_at, verified_at"
    };
}

pub(crate) use {alert_columns, instrument_columns, notification_columns};

/// Whether session `?1` is live at `?2`.
pub const SESSION_ACTIVE: &str =
    "SELECT 1 AS ok FROM sessions WHERE token_digest = ?1 AND expires_at > ?2";

/// Account `?1`'s alert version: the one row a quiet alert stream reads.
pub const ALERT_VERSION: &str = "SELECT alert_version FROM accounts WHERE id = ?1";

/// Account `?1`'s alerts. The adapter orders them: SQLite counts every row it sorts as read
/// again.
pub const OWNER_ALERTS: &str = concat!(
    "SELECT ",
    alert_columns!(),
    " FROM alerts WHERE owner_id = ?1"
);

/// Up to `?3` of account `?1`'s notifications after `?2`, of the kinds in `?4`, a JSON array.
pub const NEW_NOTIFICATIONS: &str = concat!(
    "SELECT ",
    notification_columns!(),
    " FROM notifications \
     WHERE owner_id = ?1 AND id > ?2 AND kind IN (SELECT value FROM json_each(?4)) \
     ORDER BY id LIMIT ?3"
);

/// Account `?1`'s watchlists, which a stream of prices reads once as it opens.
pub const OWNER_WATCHLISTS: &str = "SELECT revision, lists FROM watchlists WHERE owner_id = ?1";

/// Account `?1`'s linked wallets, at most `wallets::MAX_WALLETS`. The adapter orders them.
pub const OWNER_WALLETS: &str = concat!(
    "SELECT ",
    wallet_columns!(),
    " FROM wallets WHERE owner_id = ?1"
);

/// The latest change to room `?1`.
pub const ROOM_REVISION: &str =
    "SELECT COALESCE(MAX(revision), 0) AS revision FROM chat_messages WHERE room_id = ?1";

/// Up to `?4` of the people typing in room `?1` at `?3`, except `?2`. The adapter orders them.
pub const ROOM_TYPING: &str = "SELECT chat_typing.account_id AS account_id, \
       accounts.username AS username, since_at \
     FROM chat_typing INDEXED BY chat_typing_room_until \
     LEFT JOIN accounts ON accounts.id = chat_typing.account_id \
     WHERE room_id = ?1 AND account_id != ?2 AND until_at > ?3 \
     LIMIT ?4";

/// The one row that says whether the ingester and the catalog have more to read.
pub const MARKET_STATE: &str = "SELECT catalog, complete FROM market_state WHERE id = 1";

pub const MARKET_INSTRUMENTS: &str =
    concat!("SELECT ", instrument_columns!(), " FROM market_instruments");

/// Up to `?3` listed markets whose candles of interval `?1` were last copied at `?2` or before,
/// oldest first.
pub const DUE_SYNCS: &str = concat!(
    "SELECT synced_at, ",
    instrument_columns!(),
    " FROM market_syncs AS s INDEXED BY market_syncs_due \
     JOIN market_instruments AS i ON i.id = s.instrument \
     WHERE s.interval = ?1 AND s.paused = 0 AND s.synced_at <= ?2 AND i.listed = 1 \
     ORDER BY s.synced_at LIMIT ?3"
);

/// Stores a message for account `?2` while the window since `?7` has room for `?8`.
pub const CHALLENGE_CREATE: &str = "INSERT INTO wallet_challenges (id, owner_id, address, message, created_at, expires_at) \
                         SELECT ?1, ?2, ?3, ?4, ?5, ?6 \
                         WHERE (SELECT COUNT(*) FROM wallet_challenges \
                           WHERE owner_id = ?2 AND created_at >= ?7) < ?8";

/// Erases account `?1`'s other messages, once message `?2` is stored.
pub const CHALLENGE_REPLACE: &str = "UPDATE wallet_challenges SET address = NULL, message = NULL \
                         WHERE owner_id = ?1 AND id <> ?2 AND message IS NOT NULL \
                           AND EXISTS (SELECT 1 FROM wallet_challenges WHERE id = ?2)";

/// Message `?1` of account `?2`, unless it expired by `?3` or was taken.
pub const CHALLENGE_READ: &str = "SELECT address, message, created_at, expires_at FROM wallet_challenges \
                         WHERE id = ?1 AND owner_id = ?2 AND expires_at > ?3 AND message IS NOT NULL";

/// Erases the same message, after which neither statement finds it.
pub const CHALLENGE_ERASE: &str = "UPDATE wallet_challenges SET address = NULL, message = NULL \
                         WHERE id = ?1 AND owner_id = ?2 AND expires_at > ?3 AND message IS NOT NULL";

/// Links address `?3` to account `?2`, which may have `?6`, or confirms it.
pub const WALLET_LINK: &str = concat!(
    "INSERT INTO wallets (id, owner_id, address, name, linked_at, verified_at) \
                     SELECT ?1, ?2, ?3, ?4, ?5, ?5 \
                     WHERE (SELECT COUNT(*) FROM wallets WHERE owner_id = ?2 AND address <> ?3) < ?6 \
                       OR EXISTS (SELECT 1 FROM wallets WHERE owner_id = ?2 AND address = ?3) \
                     ON CONFLICT (owner_id, address) DO UPDATE SET verified_at = excluded.verified_at \
                     RETURNING ",
    wallet_columns!()
);

/// Renames wallet `?1` of account `?2`.
pub const WALLET_RENAME: &str = "UPDATE wallets SET name = ?3 WHERE id = ?1 AND owner_id = ?2";

/// Disconnects wallet `?1` of account `?2`.
pub const WALLET_UNLINK: &str = "DELETE FROM wallets WHERE id = ?1 AND owner_id = ?2";

/// Deletes the messages made before `?1`.
pub const CHALLENGES_STALE: &str = "DELETE FROM wallet_challenges WHERE created_at < ?1";

/// Takes one of account `?1`'s `?4` steps since `?3`, at `?2`. Answers nothing when none is left. A
/// window starts with its first step and ends whole.
pub const WALLET_STEP: &str = "INSERT INTO wallet_steps (owner_id, since, steps) VALUES (?1, ?2, 1) \
     ON CONFLICT (owner_id) DO UPDATE SET \
       steps = CASE WHEN since < ?3 THEN 1 ELSE steps + 1 END, \
       since = CASE WHEN since < ?3 THEN ?2 ELSE since END \
     WHERE since < ?3 OR steps < ?4 \
     RETURNING steps";

/// When account `?1`'s window of steps began.
pub const WALLET_STEPS_SINCE: &str =
    "SELECT since AS created_at FROM wallet_steps WHERE owner_id = ?1";

/// Wallet `?1` of account `?2`, with what was read for it.
pub const WALLET_LEDGER: &str = concat!(
    "SELECT ",
    wallet_columns!(),
    ", revision, body FROM wallets LEFT JOIN wallet_ledgers ON wallet_id = id \
     WHERE id = ?1 AND owner_id = ?2"
);

/// All of account `?1`'s wallets, with what was read for them.
pub const WALLET_LEDGERS: &str = concat!(
    "SELECT ",
    wallet_columns!(),
    ", revision, body FROM wallets LEFT JOIN wallet_ledgers ON wallet_id = id \
     WHERE owner_id = ?1"
);

/// Stores what was read for wallet `?1`, if account `?2` still has it and nobody stored anything
/// since revision `?3`.
pub const WALLET_LEDGER_SAVE: &str = "INSERT INTO wallet_ledgers (wallet_id, revision, body) \
     SELECT ?1, ?3 + 1, ?4 WHERE EXISTS (SELECT 1 FROM wallets WHERE id = ?1 AND owner_id = ?2) \
       AND (?3 = 0 OR EXISTS (SELECT 1 FROM wallet_ledgers WHERE wallet_id = ?1)) \
     ON CONFLICT (wallet_id) DO UPDATE SET revision = ?3 + 1, body = ?4 WHERE revision = ?3";

/// The wallet statements, exported so a local D1 runs these very ones in the tests.
pub const WALLETS: [(&str, &str); 13] = [
    ("wallet_step", WALLET_STEP),
    ("wallet_steps_since", WALLET_STEPS_SINCE),
    ("wallet_ledger", WALLET_LEDGER),
    ("wallet_ledgers", WALLET_LEDGERS),
    ("wallet_ledger_save", WALLET_LEDGER_SAVE),
    ("challenge_create", CHALLENGE_CREATE),
    ("challenge_replace", CHALLENGE_REPLACE),
    ("challenge_read", CHALLENGE_READ),
    ("challenge_erase", CHALLENGE_ERASE),
    ("wallet_link", WALLET_LINK),
    ("wallet_rename", WALLET_RENAME),
    ("wallet_unlink", WALLET_UNLINK),
    ("challenges_stale", CHALLENGES_STALE),
];

/// What open streams and the ingester repeat, by the name it is exported under.
pub const REPEATED: [(&str, &str); 11] = [
    ("session_active", SESSION_ACTIVE),
    ("alert_version", ALERT_VERSION),
    ("owner_alerts", OWNER_ALERTS),
    ("new_notifications", NEW_NOTIFICATIONS),
    ("owner_watchlists", OWNER_WATCHLISTS),
    ("owner_wallets", OWNER_WALLETS),
    ("room_revision", ROOM_REVISION),
    ("room_typing", ROOM_TYPING),
    ("market_state", MARKET_STATE),
    ("market_instruments", MARKET_INSTRUMENTS),
    ("due_syncs", DUE_SYNCS),
];
