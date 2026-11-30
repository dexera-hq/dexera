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

/// Every statement above, by the name it is exported under.
pub const REPEATED: [(&str, &str); 10] = [
    ("session_active", SESSION_ACTIVE),
    ("alert_version", ALERT_VERSION),
    ("owner_alerts", OWNER_ALERTS),
    ("new_notifications", NEW_NOTIFICATIONS),
    ("owner_watchlists", OWNER_WATCHLISTS),
    ("room_revision", ROOM_REVISION),
    ("room_typing", ROOM_TYPING),
    ("market_state", MARKET_STATE),
    ("market_instruments", MARKET_INSTRUMENTS),
    ("due_syncs", DUE_SYNCS),
];
