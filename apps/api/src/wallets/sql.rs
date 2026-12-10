//! The statements of linked wallets, exported like `moderation::sql` so a local D1 runs these very
//! ones in the tests.

#![cfg_attr(
    not(target_arch = "wasm32"),
    allow(dead_code, reason = "used by the D1 adapter")
)]

/// Columns of a linked wallet as `WalletRow` reads them.
macro_rules! wallet_columns {
    () => {
        "id, address, name, linked_at, verified_at"
    };
}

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

// A small document lives in its head. A large one's empty head selects its ordered parts.
macro_rules! ledger_segments {
    ($selector:literal) => {
        concat!(
            "SELECT ", wallet_columns!(),
            ", l.revision, COALESCE(p.body, l.body) AS body, COALESCE(p.part,0) AS part FROM wallets \
        LEFT JOIN wallet_ledgers l ON l.wallet_id = id \
        LEFT JOIN wallet_ledger_parts p ON l.body = '' AND p.wallet_id = id WHERE ", $selector
        )
    };
}

pub const WALLET_LEDGER: &str = ledger_segments!("id = ?1 AND owner_id = ?2");
pub const WALLET_LEDGERS: &str = ledger_segments!("owner_id = ?1");

/// Stores what was read for wallet `?1`, if account `?2` still has it and nobody stored anything
/// since revision `?3`.
pub const WALLET_LEDGER_SAVE: &str = "INSERT INTO wallet_ledgers (wallet_id, revision, body) \
     SELECT ?1, ?3 + 1, ?4 WHERE EXISTS (SELECT 1 FROM wallets WHERE id = ?1 AND owner_id = ?2) \
       AND (?3 = 0 OR EXISTS (SELECT 1 FROM wallet_ledgers WHERE wallet_id = ?1)) \
     ON CONFLICT (wallet_id) DO UPDATE SET revision = ?3 + 1, body = ?4 WHERE revision = ?3";

// Parts and the head participate in the same D1 transaction. Check the old revision on each
// statement before the head advances so a losing writer cannot change another writer's parts.
macro_rules! writable {
    () => { "EXISTS (SELECT 1 FROM wallets w LEFT JOIN wallet_ledgers l ON l.wallet_id = w.id WHERE w.id = ?1 AND w.owner_id = ?2 AND COALESCE(l.revision, 0) = ?3)" };
}

pub const LEDGER_PART_SAVE: &str = concat!(
    "INSERT INTO wallet_ledger_parts(wallet_id, part, body) SELECT ?1, ?4, ?5 WHERE ",
    writable!(),
    " ON CONFLICT(wallet_id, part) DO UPDATE SET body = excluded.body WHERE body <> excluded.body"
);
pub const LEDGER_PART_TRIM: &str = concat!(
    "DELETE FROM wallet_ledger_parts WHERE wallet_id = ?1 AND part >= ?4 AND ",
    writable!()
);

pub const BACKFILL_CLAIM: &str = "UPDATE wallet_history_backfills SET retry_at = ?2 WHERE wallet_id = \
        (SELECT wallet_id FROM wallet_history_backfills WHERE retry_at <= ?1 ORDER BY retry_at, wallet_id LIMIT 1) \
        RETURNING wallet_id, (SELECT owner_id FROM wallets WHERE id = wallet_history_backfills.wallet_id) AS owner_id";
pub const BACKFILL_FINISH: &str = "DELETE FROM wallet_history_backfills WHERE wallet_id = ?1 AND EXISTS \
        (SELECT 1 FROM wallets WHERE id = ?1 AND owner_id = ?2)";

pub const EXPORTED: [(&str, &str); 17] = [
    ("wallet_backfill_claim", BACKFILL_CLAIM),
    ("wallet_backfill_finish", BACKFILL_FINISH),
    ("wallet_ledger_part_save", LEDGER_PART_SAVE),
    ("wallet_ledger_part_trim", LEDGER_PART_TRIM),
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
