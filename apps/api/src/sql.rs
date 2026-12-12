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
         updated_at, armed_at"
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

/// A room's messages (`?1`) as a viewer (`?2`) sees them: with their authors' usernames and
/// pictures, the message each replies to and their reactions. The range condition follows.
macro_rules! message_query {
    () => {
        concat!(
            "SELECT m.id AS id, m.revision AS revision, m.author_id AS author_id, \
           a.username AS author_name, a.avatar_id AS author_avatar, m.body AS body, \
           m.pings AS pings, \
           m.created_at AS created_at, m.edited_at AS edited_at, m.deleted_at AS deleted_at, \
           p.id AS reply_id, p.author_id AS reply_author_id, pa.username AS reply_author_name, \
           pa.avatar_id AS reply_author_avatar, substr(p.body, 1, 100) AS reply_body, \
           p.deleted_at AS reply_deleted_at, \
           EXISTS (SELECT 1 FROM chat_blocks \
             WHERE owner_id = ?2 AND blocked_id = m.author_id) AS blocked, \
           EXISTS (SELECT 1 FROM chat_blocks \
             WHERE owner_id = ?2 AND blocked_id = p.author_id) AS reply_blocked, \
           CASE WHEN EXISTS (SELECT 1 FROM chat_reports WHERE status = 'open' \
               AND message_id = IIF(m.created_at = 0, m.reply_to, m.id)) \
             THEN (SELECT ",
            $crate::moderation::sql::rank!("ra", "rr", "rs"),
            " \
               FROM accounts AS ra JOIN chat_rooms AS rr ON rr.id = m.room_id \
               LEFT JOIN chat_standings AS rs \
                 ON rs.room_id = rr.id AND rs.account_id = ra.id \
               WHERE ra.id = IIF(m.created_at = 0, p.author_id, m.author_id)) END AS reported, \
           (SELECT json_group_array(json_array(reaction, n, mine)) FROM ( \
              SELECT reaction, COUNT(*) AS n, MAX(account_id = ?2) AS mine, \
                MIN(created_at) AS first_at \
              FROM chat_reactions WHERE message_id = m.id \
              GROUP BY reaction ORDER BY first_at)) AS reactions \
         FROM chat_messages AS m \
         LEFT JOIN accounts AS a ON a.id = m.author_id \
         LEFT JOIN chat_messages AS p ON p.id = m.reply_to \
         LEFT JOIN accounts AS pa ON pa.id = p.author_id \
         WHERE m.room_id = ?1 "
        )
    };
}

pub(crate) use {alert_columns, instrument_columns, message_query, notification_columns};

/// Whether session `?1` is live at `?2`.
pub const SESSION_ACTIVE: &str =
    "SELECT 1 AS ok FROM sessions WHERE token_digest = ?1 AND expires_at > ?2";

/// Account `?1`'s alert version: the one row a tab's quiet check reads.
pub const ALERT_VERSION: &str = "SELECT alert_version FROM accounts WHERE id = ?1";

/// Account `?1`'s alerts. The adapter orders them: SQLite counts every row it sorts as read
/// again.
pub const OWNER_ALERTS: &str = concat!(
    "SELECT ",
    alert_columns!(),
    " FROM alerts WHERE owner_id = ?1"
);

/// Up to `?2` groups of the armed alerts of every account, by market, metric and side, with their
/// lowest and highest level: what the per-minute job reads tickers and ranges for. It reads the
/// covering index alone, one entry an armed alert.
pub const ARMED_GROUPS: &str = "SELECT instrument, metric, side, MIN(level) AS lowest, \
     MAX(level) AS highest, COUNT(*) AS count FROM alerts INDEXED BY alerts_armed \
     WHERE status = ?1 GROUP BY instrument, metric, side LIMIT ?2";

/// Up to `?4` armed alerts (status `?1`) whose state may change at `?3`: below their level and
/// the level at most the high of their market and metric's bounds, above it and the level at
/// least the low, expired, or with no side yet on a market and metric that has a value. `?2` holds
/// the bounds as a JSON array of `[instrument, metric, low, high]`, only of the markets and
/// metrics that may have crossed a level, so a quiet minute reads no alert row; `?5` the markets
/// and metrics with a value, as `[instrument, metric]`. The least recently changed come first,
/// after every alert that has a side or expires: one with no side that stays unchanged (its
/// value on the level) never crowds out the rest.
pub const DUE_ALERTS: &str = concat!(
    "SELECT ",
    alert_columns!(),
    " FROM (\
       SELECT a.* FROM json_each(?2) AS j CROSS JOIN alerts AS a INDEXED BY alerts_armed \
       WHERE a.status = ?1 AND a.instrument = j.value ->> 0 AND a.metric = j.value ->> 1 \
         AND a.side = 'below' AND a.level <= j.value ->> 3 \
       UNION \
       SELECT a.* FROM json_each(?2) AS j CROSS JOIN alerts AS a INDEXED BY alerts_armed \
       WHERE a.status = ?1 AND a.instrument = j.value ->> 0 AND a.metric = j.value ->> 1 \
         AND a.side = 'above' AND a.level >= j.value ->> 2 \
       UNION \
       SELECT * FROM alerts INDEXED BY alerts_unsided WHERE status = ?1 AND side IS NULL \
         AND EXISTS (SELECT 1 FROM json_each(?5) AS v \
           WHERE v.value ->> 0 = alerts.instrument AND v.value ->> 1 = alerts.metric) \
       UNION \
       SELECT * FROM alerts INDEXED BY alerts_expiring \
       WHERE status = ?1 AND expires_at IS NOT NULL AND expires_at <= ?3\
     ) ORDER BY side IS NULL AND (expires_at IS NULL OR expires_at > ?3), updated_at LIMIT ?4"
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

/// Up to `?4` messages of room `?1` changed after revision `?3`, as `?2` sees them.
pub const CHANGED_MESSAGES: &str = concat!(
    message_query!(),
    "AND m.revision > ?3 ORDER BY m.revision LIMIT ?4"
);

/// Up to `?4` of the people typing in room `?1` at `?3`, except `?2` and whom they blocked. The adapter orders them.
pub const ROOM_TYPING: &str = "SELECT chat_typing.account_id AS account_id, \
       accounts.username AS username, since_at \
     FROM chat_typing INDEXED BY chat_typing_room_until \
     LEFT JOIN accounts ON accounts.id = chat_typing.account_id \
     WHERE room_id = ?1 AND account_id != ?2 AND until_at > ?3 \
       AND NOT EXISTS (SELECT 1 FROM chat_blocks \
         WHERE owner_id = ?2 AND blocked_id = chat_typing.account_id) \
     LIMIT ?4";

/// The one row that says whether the ingester and the catalog have more to read.
pub const MARKET_STATE: &str = "SELECT catalog, complete FROM market_state WHERE id = 1";

pub const MARKET_INSTRUMENTS: &str =
    concat!("SELECT ", instrument_columns!(), " FROM market_instruments");

/// The stored markets whose ids are in the JSON array `?1`, by primary key: the alert job reads
/// only the markets it watches.
pub const MARKET_INSTRUMENTS_OF: &str = concat!(
    "SELECT ",
    instrument_columns!(),
    " FROM market_instruments WHERE id IN (SELECT value FROM json_each(?1))"
);

/// Whether any market is stored, from the first row of the primary key.
pub const MARKET_HAS_INSTRUMENTS: &str =
    "SELECT EXISTS (SELECT 1 FROM market_instruments) AS stored";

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
pub const REPEATED: [(&str, &str); 15] = [
    ("session_active", SESSION_ACTIVE),
    ("alert_version", ALERT_VERSION),
    ("owner_alerts", OWNER_ALERTS),
    ("new_notifications", NEW_NOTIFICATIONS),
    ("armed_groups", ARMED_GROUPS),
    ("due_alerts", DUE_ALERTS),
    ("owner_watchlists", OWNER_WATCHLISTS),
    ("room_revision", ROOM_REVISION),
    ("room_typing", ROOM_TYPING),
    ("changed_messages", CHANGED_MESSAGES),
    ("market_state", MARKET_STATE),
    ("market_instruments", MARKET_INSTRUMENTS),
    ("market_instruments_of", MARKET_INSTRUMENTS_OF),
    ("market_has_instruments", MARKET_HAS_INSTRUMENTS),
    ("due_syncs", DUE_SYNCS),
];
