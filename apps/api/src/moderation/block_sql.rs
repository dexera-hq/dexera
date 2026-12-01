//! The statements blocks run, exported like `moderation::sql`.

#![cfg_attr(
    not(target_arch = "wasm32"),
    allow(dead_code, reason = "used by the D1 adapter")
)]

/// Blocks `?2` for `?1` at `?3`, within `?4` blocks.
pub const BLOCK: &str = "INSERT INTO chat_blocks (owner_id, blocked_id, created_at) \
     SELECT ?1, id, ?3 FROM accounts WHERE id = ?2 AND id != ?1 \
       AND (SELECT COUNT(*) FROM chat_blocks WHERE owner_id = ?1) < ?4 \
     ON CONFLICT (owner_id, blocked_id) DO NOTHING";
pub const BLOCKED: &str = "SELECT 1 AS ok FROM chat_blocks WHERE owner_id = ?1 AND blocked_id = ?2";
/// Whether there is an account `?2` for `?1` to block.
pub const BLOCKABLE: &str = "SELECT 1 AS ok FROM accounts WHERE id = ?2 AND id != ?1";
pub const UNBLOCK: &str = "DELETE FROM chat_blocks WHERE owner_id = ?1 AND blocked_id = ?2";
pub const BLOCKS: &str = "SELECT a.id AS id, a.username AS username, a.avatar_id AS avatar_id, \
       b.created_at AS created_at FROM chat_blocks AS b JOIN accounts AS a ON a.id = b.blocked_id \
     WHERE b.owner_id = ?1";

pub const EXPORTED: [(&str, &str); 3] =
    [("block", BLOCK), ("unblock", UNBLOCK), ("blocks", BLOCKS)];
