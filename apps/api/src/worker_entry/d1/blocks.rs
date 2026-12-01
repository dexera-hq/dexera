//! Blocks in D1 (`moderation::block_sql` has the statements).

use async_trait::async_trait;
use serde::Deserialize;
use worker::wasm_bindgen::JsValue;

use super::{D1Store, avatar, id, time};
use crate::{
    auth::credentials::Username,
    clock::Timestamp,
    moderation::{
        block_sql as sql,
        blocks::{BlockRecord, BlockStore, Blocked},
    },
    store::{AccountId, StoreResult},
};

#[derive(Deserialize)]
struct BlockRow {
    id: String,
    username: Option<String>,
    avatar_id: Option<String>,
    created_at: i64,
}

#[async_trait]
impl BlockStore for D1Store {
    async fn block(
        &self,
        owner: AccountId,
        blocked: AccountId,
        now: Timestamp,
        max: u32,
    ) -> StoreResult<Blocked> {
        let values = vec![id(owner), id(blocked), time(now), JsValue::from(max)];
        if self.changes("block_person", sql::BLOCK, values).await? > 0 {
            return Ok(Blocked::Done);
        }
        let both = || vec![id(owner), id(blocked)];
        if self.finds("blocked", sql::BLOCKED, both()).await? {
            return Ok(Blocked::Done);
        }
        Ok(
            if self.finds("blocked_exists", sql::BLOCKABLE, both()).await? {
                Blocked::Full
            } else {
                Blocked::Nobody
            },
        )
    }

    async fn unblock(&self, owner: AccountId, blocked: AccountId) -> StoreResult<()> {
        self.changes("unblock_person", sql::UNBLOCK, vec![id(owner), id(blocked)])
            .await
            .map(drop)
    }

    async fn blocks(&self, owner: AccountId) -> StoreResult<Vec<BlockRecord>> {
        let rows: Vec<BlockRow> = self.all("blocks", sql::BLOCKS, vec![id(owner)]).await?;
        rows.into_iter()
            .map(|row| {
                Ok(BlockRecord {
                    id: AccountId::from_stored(&row.id)?,
                    name: row.username.map(Username::from_stored),
                    avatar: avatar(row.avatar_id)?,
                    at: Timestamp::from_unix_ms(row.created_at),
                })
            })
            .collect()
    }
}
