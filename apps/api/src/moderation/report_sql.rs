//! The statements reports run, exported like `moderation::sql`.

#![cfg_attr(
    not(target_arch = "wasm32"),
    allow(unused_macros, unused_imports, reason = "used by the D1 adapter")
)]

use super::sql::{claimed, facts, may_open};

/// Whether account `?2` may still report subject `?1` in room `?3` at `?4`: they can open it, have
/// made fewer than `?6` reports since `?5`, and have neither an open report of it nor one of the
/// last day.
macro_rules! may_report {
    () => {
        concat!(
            may_open!("?2", "?3"),
            " AND (SELECT COUNT(*) FROM chat_reporters \
                 WHERE account_id = ?2 AND created_at >= ?5) < ?6 \
               AND NOT EXISTS (SELECT 1 FROM chat_reporters AS x \
                 JOIN chat_reports AS r ON r.id = x.report_id \
                 WHERE x.account_id = ?2 AND r.subject = ?1 \
                   AND (r.status = 'open' OR x.created_at > ?4 - 86400000)) "
        )
    };
}

/// Opens the report of message `?7` with a copy of it, or joins the open one.
pub const REPORT_MESSAGE: &str = concat!(
    "INSERT INTO chat_reports (subject, kind, room_id, room_name, room_private, message_id, \
       person_id, person_name, body, sent_at, status, created_at) \
     SELECT ?1, 'message', r.id, r.name, r.password_digest IS NOT NULL, m.id, m.author_id, \
       a.username, m.body, m.created_at, 'open', ?4 \
     FROM chat_messages AS m JOIN chat_rooms AS r ON r.id = m.room_id \
     JOIN accounts AS a ON a.id = m.author_id \
     WHERE m.id = ?7 AND m.room_id = ?3 AND m.deleted_at IS NULL AND m.author_id != ?2 AND ",
    may_report!(),
    "ON CONFLICT (subject) WHERE status = 'open' DO UPDATE SET reports = reports + 1"
);

/// Opens the report of person `?7`, met in room `?3`, or joins the open one. A private room is
/// not named.
pub const REPORT_PERSON: &str = concat!(
    "INSERT INTO chat_reports (subject, kind, room_id, room_name, person_id, person_name, \
       status, created_at) \
     SELECT ?1, 'person', CASE WHEN r.password_digest IS NULL THEN r.id END, \
       CASE WHEN r.password_digest IS NULL THEN r.name END, a.id, a.username, 'open', ?4 \
     FROM accounts AS a JOIN chat_rooms AS r ON r.id = ?3 \
     WHERE a.id = ?7 AND a.id != ?2 AND ",
    may_report!(),
    "ON CONFLICT (subject) WHERE status = 'open' DO UPDATE SET reports = reports + 1"
);

/// Opens the report of room `?3`, or joins the open one. Its owner is the person reported; `?7` is
/// unused, so every kind binds the same values.
pub const REPORT_ROOM: &str = concat!(
    "INSERT INTO chat_reports (subject, kind, room_id, room_name, room_private, person_id, \
       person_name, status, created_at) \
     SELECT ?1, 'room', r.id, r.name, r.password_digest IS NOT NULL, r.owner_id, a.username, \
       'open', ?4 \
     FROM chat_rooms AS r JOIN accounts AS a ON a.id = r.owner_id \
     WHERE r.id = ?3 AND r.owner_id != ?2 AND ?7 IS NULL AND ",
    may_report!(),
    "ON CONFLICT (subject) WHERE status = 'open' DO UPDATE SET reports = reports + 1"
);

/// Who made the report, with their reason `?7` and note `?8`. A message (`?9`) must still be there
/// and someone else's.
pub const REPORTER: &str = concat!(
    "INSERT INTO chat_reporters (report_id, account_id, reason, note, created_at) \
     SELECT id, ?2, ?7, ?8, ?4 FROM chat_reports WHERE subject = ?1 AND status = 'open' \
       AND (?9 IS NULL OR EXISTS (SELECT 1 FROM chat_messages WHERE id = ?9 AND room_id = ?3 \
         AND author_id != ?2 AND deleted_at IS NULL)) AND ",
    may_report!()
);

/// Leaves a marker in room `?1` that message `?2` was reported by the statements before it at
/// `?3`, once. Only the streams of those who moderate the room act on it (`chat::store::Marker`).
pub const MARK_REPORTED: &str = "INSERT INTO chat_messages \
       (room_id, author_id, body, reply_to, created_at, deleted_at, revision) \
     SELECT r.id, r.owner_id, 'report', ?2, 0, ?3, \
       (SELECT COALESCE(MAX(revision), 0) + 1 FROM chat_messages WHERE room_id = ?1) \
     FROM chat_rooms AS r WHERE r.id = ?1 AND EXISTS (SELECT 1 FROM chat_reports WHERE message_id = ?2 AND status = 'open' \
       AND created_at = ?3 AND reports = 1)";

/// Marks report `?2` of a message, closed or reopened at `?3` by claim `?1`.
pub const MARK_HANDLED: &str = concat!(
    "INSERT INTO chat_messages \
       (room_id, author_id, body, reply_to, created_at, deleted_at, revision) \
     SELECT r.id, r.owner_id, 'report', m.id, 0, ?3, \
       (SELECT COALESCE(MAX(revision), 0) + 1 FROM chat_messages WHERE room_id = r.id) \
     FROM chat_reports AS report JOIN chat_rooms AS r ON r.id = report.room_id \
     JOIN chat_messages AS m ON m.id = report.message_id WHERE report.id = ?2 AND ",
    claimed!("?1")
);

/// Whether `?2` reported subject `?1` and that stands.
pub const REPORTED: &str = "SELECT 1 AS ok FROM chat_reporters AS x \
     JOIN chat_reports AS r ON r.id = x.report_id \
     WHERE x.account_id = ?2 AND r.subject = ?1 \
       AND (r.status = 'open' OR x.created_at > ?3 - 86400000) LIMIT 1";

macro_rules! report_columns {
    () => {
        "SELECT r.id AS id, r.kind AS kind, r.room_id AS room_id, r.room_name AS room_name, \
           r.room_private AS room_private, r.message_id AS message_id, r.person_id AS person_id, \
           r.person_name AS person_name, r.body AS body, r.sent_at AS sent_at, \
           r.status AS status, r.reports AS reports, h.username AS handled_by, \
           r.handled_at AS handled_at, r.note AS note, r.created_at AS created_at, \
           (SELECT json_group_array(DISTINCT reason) FROM chat_reporters \
            WHERE report_id = r.id) AS reasons, \
           EXISTS (SELECT 1 FROM chat_messages WHERE id = r.message_id \
             AND deleted_at IS NULL) AS there, \
           EXISTS (SELECT 1 FROM chat_rooms WHERE id = r.room_id AND owner_id = ?1) AS own_room \
         FROM chat_reports AS r LEFT JOIN accounts AS h ON h.id = r.handled_by "
    };
}

/// The staff's queue of open reports as `?1` sees it, before `?2`. Nobody handles a report about
/// themselves.
pub const QUEUE_OPEN: &str = concat!(
    report_columns!(),
    "WHERE r.status = 'open' AND r.id < ?2 AND r.person_id != ?1 ORDER BY r.id DESC LIMIT ?3"
);

/// The same of closed reports.
pub const QUEUE_CLOSED: &str = concat!(
    report_columns!(),
    "WHERE r.status != 'open' AND r.id < ?2 AND r.person_id != ?1 ORDER BY r.id DESC LIMIT ?3"
);

pub const ONE: &str = concat!(report_columns!(), "WHERE r.id = ?2 AND r.person_id != ?1");

/// Open reports of messages in room `?2`, as `?1`, who moderates it at rank `?3`, may see them:
/// about people below them.
pub const IN_ROOM: &str = concat!(
    report_columns!(),
    "JOIN accounts AS p ON p.id = r.person_id \
     JOIN chat_rooms AS room ON room.id = r.room_id \
     LEFT JOIN chat_standings AS s ON s.room_id = r.room_id AND s.account_id = r.person_id \
     WHERE r.room_id = ?2 AND r.kind = 'message' AND r.status = 'open' AND r.person_id != ?1 \
       AND ?3 > MAX(CASE p.staff_role WHEN 'admin' THEN 4 WHEN 'moderator' THEN 3 ELSE 0 END, \
         CASE WHEN room.owner_id = p.id THEN 2 WHEN s.moderator = 1 THEN 1 ELSE 0 END) \
     ORDER BY r.id DESC LIMIT ?4"
);

pub const REPORTERS: &str = "SELECT a.username AS username, x.account_id AS account_id, \
       x.reason AS reason, x.note AS note, x.created_at AS created_at \
     FROM chat_reporters AS x JOIN accounts AS a ON a.id = x.account_id \
     WHERE x.report_id = ?1 ORDER BY x.created_at LIMIT ?2";

/// Records that `?4` did `?2` to report `?5` (its status `?6` before, at `?7`, facts `?8`, note
/// `?9`). Opening one is recorded once an hour for each person.
pub const REPORT_CLAIM: &str = concat!(
    "INSERT INTO chat_audit (id, action, authority, actor_id, actor_name, target_id, target_name, \
       room_id, room_name, room_private, message_id, report_id, reason, created_at) \
     SELECT ?1, ?2, ?3, ?4, (SELECT username FROM accounts WHERE id = ?4), r.person_id, \
       r.person_name, r.room_id, r.room_name, r.room_private, r.message_id, r.id, ?9, ?7 \
     FROM chat_reports AS r WHERE r.id = ?5 AND r.person_id != ?4 AND r.status = ?6 AND ",
    facts!("?4", "NULL"),
    " IS ?8 AND (?2 != 'view_report' OR NOT EXISTS (SELECT 1 FROM chat_audit AS v \
         WHERE v.report_id = r.id AND v.actor_id = ?4 AND v.action = 'view_report' \
           AND v.created_at > ?7 - 3600000)) \
       AND (?2 != 'reopen_report' OR NOT EXISTS (SELECT 1 FROM chat_reports AS other \
         WHERE other.subject = r.subject AND other.status = 'open'))"
);

/// Gives report `?2` its status `?3`, and who closed it.
pub const SET_STATUS: &str = concat!(
    "UPDATE chat_reports SET status = ?3, handled_by = ?4, handled_at = ?5, note = ?6 \
     WHERE id = ?2 AND ",
    claimed!("?1")
);

/// The ids of up to `?4` messages of room `?1` on each side of message `?3`, with it.
macro_rules! context_ids {
    () => {
        "SELECT id FROM (SELECT id FROM chat_messages WHERE room_id = ?1 AND id <= ?3 \
           AND deleted_at IS NULL ORDER BY id DESC LIMIT ?4 + 1) \
         UNION SELECT id FROM (SELECT id FROM chat_messages WHERE room_id = ?1 AND id > ?3 \
           AND deleted_at IS NULL ORDER BY id LIMIT ?4)"
    };
}
pub(crate) use context_ids;

/// Whether `?2` had report `?1` opened and recorded since `?3`.
pub const VIEWED: &str = "SELECT 1 AS ok FROM chat_audit \
     WHERE report_id = ?1 AND actor_id = ?2 AND action = 'view_report' AND created_at > ?3";

/// Deletes what its retention ended: closed before `?1`, or made before `?2`.
pub const EXPIRE: &str = "DELETE FROM chat_reports \
     WHERE (status != 'open' AND handled_at < ?1) OR created_at < ?2";

/// Blocks `?2` for `?1` at `?3`, within `?4` blocks.
pub const BLOCK: &str = "INSERT INTO chat_blocks (owner_id, blocked_id, created_at) \
     SELECT ?1, id, ?3 FROM accounts WHERE id = ?2 AND id != ?1 \
       AND (SELECT COUNT(*) FROM chat_blocks WHERE owner_id = ?1) < ?4 \
     ON CONFLICT (owner_id, blocked_id) DO NOTHING";
pub const BLOCKED: &str = "SELECT 1 AS ok FROM chat_blocks WHERE owner_id = ?1 AND blocked_id = ?2";
pub const UNBLOCK: &str = "DELETE FROM chat_blocks WHERE owner_id = ?1 AND blocked_id = ?2";
pub const BLOCKS: &str = "SELECT a.id AS id, a.username AS username, a.avatar_id AS avatar_id, \
       b.created_at AS created_at FROM chat_blocks AS b JOIN accounts AS a ON a.id = b.blocked_id \
     WHERE b.owner_id = ?1";

pub const EXPORTED: [(&str, &str); 16] = [
    ("report_message", REPORT_MESSAGE),
    ("report_person", REPORT_PERSON),
    ("report_room", REPORT_ROOM),
    ("reporter", REPORTER),
    ("report_mark", MARK_REPORTED),
    ("report_unmark", MARK_HANDLED),
    ("report_queue", QUEUE_OPEN),
    ("report_queue_closed", QUEUE_CLOSED),
    ("report_one", ONE),
    ("reports_in_room", IN_ROOM),
    ("report_claim", REPORT_CLAIM),
    ("report_status", SET_STATUS),
    ("report_expire", EXPIRE),
    ("block", BLOCK),
    ("unblock", UNBLOCK),
    ("blocks", BLOCKS),
];
