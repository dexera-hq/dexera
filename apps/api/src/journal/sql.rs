//! Owner-scoped journal statements, also exercised over actual D1 migrations.
#![cfg_attr(
    not(target_arch = "wasm32"),
    allow(dead_code, reason = "used by the D1 adapter")
)]

pub const LIST: &str = "SELECT wallet_id, trade_number, version, notes, tags, trade, recorded_at, updated_at FROM trade_journal WHERE owner_id = ?1 ORDER BY updated_at DESC, wallet_id, trade_number LIMIT ?2";
pub const GET: &str = "SELECT wallet_id, trade_number, version, notes, tags, trade, recorded_at, updated_at FROM trade_journal WHERE owner_id = ?1 AND wallet_id = ?2 AND trade_number = ?3";
// Check capacity and the expected version in the write itself. A removed/recreated entry has a
// fresh UUID, so a stale edit or delete can never match it (including two concurrent first writes).
pub const SAVE: &str = "INSERT INTO trade_journal (owner_id, wallet_id, trade_number, version, notes, tags, trade, recorded_at, updated_at) \
 SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 FROM wallets w WHERE w.id = ?2 AND w.owner_id = ?1 \
 AND ((SELECT COUNT(*) FROM trade_journal WHERE owner_id = ?1) < ?11 OR EXISTS \
 (SELECT 1 FROM trade_journal WHERE owner_id = ?1 AND wallet_id = ?2 AND trade_number = ?3)) \
 AND (?10 IS NULL OR EXISTS (SELECT 1 FROM trade_journal WHERE owner_id = ?1 AND wallet_id = ?2 AND trade_number = ?3 AND version = ?10)) \
 ON CONFLICT (wallet_id, trade_number) DO UPDATE SET version = excluded.version, notes = excluded.notes, tags = excluded.tags, updated_at = excluded.updated_at \
 WHERE trade_journal.owner_id = ?1 AND trade_journal.version = ?10";
pub const DELETE: &str = "DELETE FROM trade_journal WHERE owner_id = ?1 AND wallet_id = ?2 AND trade_number = ?3 AND version = ?4";

pub const EXPORTED: [(&str, &str); 4] = [
    ("journal_list", LIST),
    ("journal_get", GET),
    ("journal_save", SAVE),
    ("journal_delete", DELETE),
];
