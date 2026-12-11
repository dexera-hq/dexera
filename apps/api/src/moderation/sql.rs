//! The statements moderation runs. They build outside the Worker and are exported with the
//! contract (`plan::manifest`), so `tests/harness/chat-moderation.test.mjs` runs these very
//! statements on D1.
//!
//! An action is one transaction. `CLAIM` stores its audit row, under a new id, only while the
//! facts about the actor and the target still read as they did when Rust decided. Every other
//! statement requires that row, so either all of it happens, with its record, or none of it.

#![cfg_attr(
    not(target_arch = "wasm32"),
    allow(unused_macros, unused_imports, reason = "used by the D1 adapter")
)]

/// What is known about account `$account`, in room `$room` when there is one (`standing::Facts`).
macro_rules! facts {
    ($account:literal, $room:literal) => {
        concat!(
            "(SELECT json_object('staff', fa.staff_role, \
               'suspended_until', fa.chat_suspended_until, \
               'suspended_rank', fa.chat_suspended_rank, \
               'private', CASE WHEN fr.id IS NULL THEN NULL ELSE fr.password_digest IS NOT NULL END, \
               'owner', fr.owner_id = fa.id, 'member', fm.account_id IS NOT NULL, \
               'moderator', fs.moderator, 'timed_out_until', fs.timed_out_until, \
               'timed_out_rank', fs.timed_out_rank, 'shut_out', fs.shut_out, \
               'shut_out_rank', fs.shut_out_rank) \
             FROM accounts AS fa LEFT JOIN chat_rooms AS fr ON fr.id = ",
            $room,
            " LEFT JOIN chat_members AS fm ON fm.room_id = fr.id AND fm.account_id = fa.id \
             LEFT JOIN chat_standings AS fs ON fs.room_id = fr.id AND fs.account_id = fa.id \
             WHERE fa.id = ",
            $account,
            ")"
        )
    };
}

/// Whether account `$account` may open room `$room`, as a condition.
macro_rules! may_open {
    ($account:literal, $room:literal) => {
        concat!(
            "EXISTS (SELECT 1 FROM chat_rooms AS mr \
               LEFT JOIN chat_standings AS ms ON ms.room_id = mr.id AND ms.account_id = ",
            $account,
            " WHERE mr.id = ",
            $room,
            " AND ms.shut_out IS NULL AND (mr.password_digest IS NULL OR mr.owner_id = ",
            $account,
            " OR EXISTS (SELECT 1 FROM chat_members AS mm WHERE mm.room_id = mr.id \
               AND mm.account_id = ",
            $account,
            ")))"
        )
    };
}

/// Whether account `$account` may post, edit, react or type in room `$room` at `$now`.
macro_rules! may_speak {
    ($account:literal, $room:literal, $now:literal) => {
        concat!(
            "EXISTS (SELECT 1 FROM chat_rooms AS mr JOIN accounts AS ma ON ma.id = ",
            $account,
            " LEFT JOIN chat_standings AS ms ON ms.room_id = mr.id AND ms.account_id = ma.id \
             WHERE mr.id = ",
            $room,
            " AND ms.shut_out IS NULL AND COALESCE(ms.timed_out_until, 0) <= ",
            $now,
            " AND COALESCE(ma.chat_suspended_until, 0) <= ",
            $now,
            " AND (mr.password_digest IS NULL OR mr.owner_id = ma.id OR EXISTS ( \
               SELECT 1 FROM chat_members AS mm WHERE mm.room_id = mr.id \
                 AND mm.account_id = ma.id)))"
        )
    };
}

/// Whether the action claimed as `$claim` was stored.
macro_rules! claimed {
    ($claim:literal) => {
        concat!("EXISTS (SELECT 1 FROM chat_audit WHERE id = ", $claim, ")")
    };
}

/// How high account `$account` stands in room `$room`, with what the room holds about them in
/// `$held`: `standing::Rank`, as `Standing::rank` has it.
macro_rules! rank {
    ($account:literal, $room:literal, $held:literal) => {
        concat!(
            "MAX(CASE ",
            $account,
            ".staff_role WHEN 'admin' THEN 4 WHEN 'moderator' THEN 3 ELSE 0 END, CASE WHEN ",
            $room,
            ".owner_id = ",
            $account,
            ".id THEN 2 WHEN ",
            $held,
            ".moderator = 1 THEN 1 ELSE 0 END)"
        )
    };
}

pub(crate) use {claimed, facts, may_open, may_speak, rank};

/// What is known about accounts `?1` and `?2` in room `?3`.
pub const FACTS: &str = concat!(
    "SELECT ",
    facts!("?1", "?3"),
    " AS actor, ",
    facts!("?2", "?3"),
    " AS target"
);

/// Stores action `?2` as the audit row `?1`, while actor `?4` reads `?13` and target `?5` reads
/// `?14` in room `?17`, which is `?6` or, for a decision of the platform's, none. `?15` is how many
/// rooms the target may own when they are given one, and `?16` is 1 when an admin gives up their
/// own role, which the last one cannot. A message (`?7`) must still be the target's and there, and
/// a report (`?12`) must be about it.
pub const CLAIM: &str = concat!(
    "INSERT INTO chat_audit (id, action, authority, actor_id, actor_name, target_id, target_name, \
       room_id, room_name, room_private, message_id, report_id, reason, until_at, detail, created_at) \
     SELECT ?1, ?2, ?3, ?4, (SELECT username FROM accounts WHERE id = ?4), ?5, \
       (SELECT username FROM accounts WHERE id = ?5), ?6, \
       (SELECT name FROM chat_rooms WHERE id = ?6), \
       (SELECT password_digest IS NOT NULL FROM chat_rooms WHERE id = ?6), \
       ?7, ?12, ?8, ?9, ?10, ?11 \
     WHERE ",
    facts!("?4", "?17"),
    " IS ?13 AND ",
    facts!("?5", "?17"),
    " IS ?14 \
       AND (?7 IS NULL OR EXISTS (SELECT 1 FROM chat_messages \
             WHERE id = ?7 AND room_id = ?6 AND author_id = ?5 AND deleted_at IS NULL)) \
       AND (?15 IS NULL OR (SELECT COUNT(*) FROM chat_rooms WHERE owner_id = ?5) < ?15) \
       AND (?16 = 0 OR (SELECT COUNT(*) FROM accounts WHERE staff_role = 'admin') > 1) \
       AND (?12 IS NULL OR EXISTS (SELECT 1 FROM chat_reports WHERE id = ?12 AND message_id = ?7))"
);

/// Sets when account `?3` may speak again in room `?2` (null: now), as decided at rank `?5`.
pub const TIME_OUT: &str = concat!(
    "INSERT INTO chat_standings (room_id, account_id, timed_out_until, timed_out_rank) \
     SELECT ?2, ?3, ?4, ?5 WHERE ",
    claimed!("?1"),
    " ON CONFLICT (room_id, account_id) DO UPDATE SET \
       timed_out_until = excluded.timed_out_until, timed_out_rank = excluded.timed_out_rank"
);

/// Shuts account `?3` out of room `?2` as `?4` (null: lets them back in), at rank `?5`.
pub const SHUT_OUT: &str = concat!(
    "INSERT INTO chat_standings (room_id, account_id, shut_out, shut_out_rank) \
     SELECT ?2, ?3, ?4, ?5 WHERE ",
    claimed!("?1"),
    " ON CONFLICT (room_id, account_id) DO UPDATE SET \
       shut_out = excluded.shut_out, shut_out_rank = excluded.shut_out_rank, moderator = 0"
);

pub const SET_MODERATOR: &str = concat!(
    "INSERT INTO chat_standings (room_id, account_id, moderator) SELECT ?2, ?3, ?4 WHERE ",
    claimed!("?1"),
    " ON CONFLICT (room_id, account_id) DO UPDATE SET moderator = excluded.moderator"
);

pub const DROP_MEMBER: &str = concat!(
    "DELETE FROM chat_members WHERE room_id = ?2 AND account_id = ?3 AND ",
    claimed!("?1")
);

/// Makes account `?3` a member of room `?2` again, at `?4`, when it is private and not theirs.
pub const ADD_MEMBER: &str = concat!(
    "INSERT INTO chat_members (room_id, account_id, joined_at) \
     SELECT id, ?3, ?4 FROM chat_rooms \
     WHERE id = ?2 AND password_digest IS NOT NULL AND owner_id != ?3 AND ",
    claimed!("?1"),
    " ON CONFLICT (room_id, account_id) DO NOTHING"
);

/// Takes from account `?3` what room `?2` told them and shows of them.
pub const DROP_NOTICES: &str = concat!(
    "DELETE FROM notifications WHERE room_id = ?2 AND owner_id = ?3 AND ",
    claimed!("?1")
);
pub const DROP_TYPING: &str = concat!(
    "DELETE FROM chat_typing WHERE room_id = ?2 AND account_id = ?3 AND ",
    claimed!("?1")
);

/// Leaves a deleted message by account `?3` in room `?2`, which tells the person's open streams
/// that their standing changed. Streams send it to nobody; `created_at` 0 tells it from a message
/// and keeps it out of the limits on posting.
pub const MARK: &str = concat!(
    "INSERT INTO chat_messages (room_id, author_id, body, created_at, deleted_at, revision) \
     SELECT ?2, ?3, 'standing', 0, ?4, \
       (SELECT COALESCE(MAX(revision), 0) + 1 FROM chat_messages WHERE room_id = ?2) WHERE ",
    claimed!("?1")
);

pub const TRANSFER: &str = concat!(
    "UPDATE chat_rooms SET owner_id = ?3 WHERE id = ?2 AND ",
    claimed!("?1")
);

/// Deletes the message `?3` of room `?2` at `?4`.
pub const DELETE_MESSAGE: &str = concat!(
    "UPDATE chat_messages SET body = '', pings = NULL, deleted_at = ?4, revision = \
       (SELECT COALESCE(MAX(revision), 0) + 1 FROM chat_messages WHERE room_id = ?2) \
     WHERE room_id = ?2 AND id = ?3 AND deleted_at IS NULL AND ",
    claimed!("?1")
);
pub const DROP_REACTIONS: &str = concat!(
    "DELETE FROM chat_reactions WHERE message_id = ?2 AND ",
    claimed!("?1")
);
pub const DROP_MENTIONS: &str = concat!(
    "DELETE FROM notifications WHERE message_id = ?2 AND ",
    claimed!("?1")
);
/// Sends the replies to message `?3` of room `?2` again, with what they now answer.
pub const TOUCH_REPLIES: &str = concat!(
    "UPDATE chat_messages SET revision = \
       (SELECT MAX(revision) FROM chat_messages WHERE room_id = ?2) + reply.position \
     FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS position FROM chat_messages \
           WHERE room_id = ?2 AND id > ?3 AND reply_to = ?3 AND deleted_at IS NULL) AS reply \
     WHERE chat_messages.id = reply.id AND ",
    claimed!("?1")
);

pub const DELETE_ROOM: &str = concat!("DELETE FROM chat_rooms WHERE id = ?2 AND ", claimed!("?1"));

pub const SUSPEND: &str = concat!(
    "UPDATE accounts SET chat_suspended_until = ?3, chat_suspended_rank = ?4 WHERE id = ?2 AND ",
    claimed!("?1")
);
pub const SET_ROLE: &str = concat!(
    "UPDATE accounts SET staff_role = ?3 WHERE id = ?2 AND ",
    claimed!("?1")
);

/// Adds account `?2` to private room `?1` at `?3`, unless someone shut them out or suspended them.
pub const JOIN: &str = "INSERT INTO chat_members (room_id, account_id, joined_at) \
     SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM chat_standings \
         WHERE room_id = ?1 AND account_id = ?2 AND shut_out IS NOT NULL) \
       AND NOT EXISTS (SELECT 1 FROM accounts WHERE id = ?2 AND chat_suspended_until > ?3) \
     ON CONFLICT (room_id, account_id) DO UPDATE SET joined_at = joined_at";

/// Leaves private room `?1`, unless the account (`?2`) owns it.
pub const LEAVE: &str = "DELETE FROM chat_members WHERE room_id = ?1 AND account_id = ?2 \
     AND NOT EXISTS (SELECT 1 FROM chat_rooms WHERE id = ?1 AND owner_id = ?2)";
/// What leaving room `?1` at `?3` leaves of account `?2`: no role, and for a public room that it
/// was left.
pub const LEFT: &str = concat!(
    "INSERT INTO chat_standings (room_id, account_id, left_at) \
     SELECT r.id, ?2, CASE WHEN r.password_digest IS NULL THEN ?3 END FROM chat_rooms AS r \
     WHERE r.id = ?1 AND r.owner_id != ?2 AND ",
    may_open!("?2", "?1"),
    " ON CONFLICT (room_id, account_id) DO UPDATE SET left_at = excluded.left_at, moderator = 0"
);
/// Returns to public room `?1`.
pub const RETURN: &str = "UPDATE chat_standings SET left_at = NULL \
     WHERE room_id = ?1 AND account_id = ?2 AND left_at IS NOT NULL";

/// What `?2` was typing in room `?1`, when they leave.
pub const LEAVE_TYPING: &str = "DELETE FROM chat_typing WHERE room_id = ?1 AND account_id = ?2";
pub const OWNER: &str = "SELECT owner_id FROM chat_rooms WHERE id = ?1";
/// How many rooms `?1` owns.
pub const OWNED: &str = "SELECT COUNT(*) AS count FROM chat_rooms WHERE owner_id = ?1";

/// Deletes the log before `?1`.
pub const EXPIRE_AUDIT: &str = "DELETE FROM chat_audit WHERE created_at < ?1";
/// Deletes standings that no longer say anything at `?1`.
pub const EXPIRE_STANDINGS: &str = "DELETE FROM chat_standings WHERE moderator = 0 \
     AND shut_out IS NULL AND left_at IS NULL AND COALESCE(timed_out_until, 0) <= ?1";

/// The room `?1` if account `?2` may open it, with what it holds about them.
pub const ACCESSIBLE_ROOM: &str = "SELECT r.id AS id, r.name AS name, r.owner_id AS owner_id, \
       r.password_digest AS password_digest, s.moderator AS moderator, \
       s.timed_out_until AS timed_out_until, s.left_at AS left_at \
     FROM chat_rooms AS r \
     LEFT JOIN chat_standings AS s ON s.room_id = r.id AND s.account_id = ?2 \
     WHERE r.id = ?1 AND s.shut_out IS NULL \
       AND (r.password_digest IS NULL OR r.owner_id = ?2 OR EXISTS ( \
         SELECT 1 FROM chat_members WHERE room_id = ?1 AND account_id = ?2))";

/// Everyone room `?1` holds something about (its owner, members, moderators, those timed out at
/// `?2` or shut out), with what it holds.
pub const PEOPLE: &str = concat!(
    "SELECT a.id AS id, a.username AS username, a.avatar_id AS avatar_id, ",
    facts!("a.id", "?1"),
    " AS facts FROM ( \
       SELECT owner_id AS account_id FROM chat_rooms WHERE id = ?1 \
       UNION SELECT account_id FROM chat_standings WHERE room_id = ?1 \
         AND (moderator = 1 OR timed_out_until > ?2 OR shut_out IS NOT NULL) \
       UNION SELECT account_id FROM chat_members WHERE room_id = ?1 LIMIT ?3) AS p \
     JOIN accounts AS a ON a.id = p.account_id"
);

/// Account `?1`, or the one named `?2`, as it stands in room `?3`.
pub const PERSON: &str = concat!(
    "SELECT a.id AS id, a.username AS username, a.avatar_id AS avatar_id, ",
    facts!("a.id", "?3"),
    " AS facts FROM accounts AS a WHERE a.id = ?1 OR a.username_key = ?2 LIMIT 1"
);

/// Platform staff.
pub const STAFF: &str = concat!(
    "SELECT a.id AS id, a.username AS username, a.avatar_id AS avatar_id, ",
    facts!("a.id", "NULL"),
    " AS facts FROM accounts AS a WHERE a.staff_role IS NOT NULL LIMIT ?1"
);

macro_rules! audit_columns {
    () => {
        "SELECT seq, action, authority, actor_name, target_name, room_name, reason, until_at, \
           detail, created_at FROM chat_audit "
    };
}

/// The log of room `?1` before `?2`, newest first. Reports are the platform's.
pub const ROOM_AUDIT: &str = concat!(
    audit_columns!(),
    "WHERE room_id = ?1 AND seq < ?2 AND action NOT IN ('view_report', 'close_report', \
       'reopen_report') ORDER BY seq DESC LIMIT ?3"
);

/// The platform's log before `?1`, newest first: nothing of private rooms but what was done
/// through a report, and who gave roles or opened reports only for admins (`?3`).
pub const PLATFORM_AUDIT: &str = concat!(
    audit_columns!(),
    "WHERE seq < ?1 AND (room_private IS NOT 1 OR report_id IS NOT NULL) \
       AND (?3 = 1 OR action NOT IN ('set_role', 'view_report')) ORDER BY seq DESC LIMIT ?2"
);

/// The statements the harness runs, by the name they are exported under.
pub const EXPORTED: [(&str, &str); 21] = [
    ("facts", FACTS),
    ("claim", CLAIM),
    ("time_out", TIME_OUT),
    ("shut_out", SHUT_OUT),
    ("set_moderator", SET_MODERATOR),
    ("drop_member", DROP_MEMBER),
    ("add_member", ADD_MEMBER),
    ("drop_notices", DROP_NOTICES),
    ("drop_typing", DROP_TYPING),
    ("mark", MARK),
    ("transfer", TRANSFER),
    ("delete_message", DELETE_MESSAGE),
    ("suspend", SUSPEND),
    ("set_role", SET_ROLE),
    ("join", JOIN),
    ("leave", LEAVE),
    ("left", LEFT),
    ("accessible_room", ACCESSIBLE_ROOM),
    ("people", PEOPLE),
    ("room_audit", ROOM_AUDIT),
    ("platform_audit", PLATFORM_AUDIT),
];
