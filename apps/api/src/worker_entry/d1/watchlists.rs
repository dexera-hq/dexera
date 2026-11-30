//! Watchlists in D1.

use async_trait::async_trait;
use serde::Deserialize;
use worker::wasm_bindgen::JsValue;

use super::{D1Store, text};
use crate::{
    sql,
    store::{AccountId, StoreError, StoreResult},
    watchlists::{WatchlistStore, Watchlists},
};

#[derive(Deserialize)]
struct WatchlistsRow {
    revision: u32,
    lists: String,
}

#[async_trait]
impl WatchlistStore for D1Store {
    async fn load(&self, owner: AccountId) -> StoreResult<Watchlists> {
        let rows: Vec<WatchlistsRow> = self
            .all(
                "watchlists_load",
                sql::OWNER_WATCHLISTS,
                vec![text(&owner.to_string())],
            )
            .await?;
        let Some(row) = rows.into_iter().next() else {
            return Ok(Watchlists::default());
        };
        let doc = Watchlists {
            revision: row.revision,
            lists: serde_json::from_str(&row.lists).map_err(|_| StoreError)?,
        };
        if !doc.valid() {
            return Err(StoreError);
        }
        Ok(doc)
    }

    async fn replace(
        &self,
        owner: AccountId,
        expected: u32,
        next: &Watchlists,
    ) -> StoreResult<bool> {
        let lists = serde_json::to_string(&next.lists).map_err(|_| StoreError)?;
        let sql = if expected == 0 {
            "INSERT INTO watchlists (owner_id, revision, lists) VALUES (?1, ?2, ?3) ON CONFLICT(owner_id) DO NOTHING"
        } else {
            "UPDATE watchlists SET revision = ?2, lists = ?3 WHERE owner_id = ?1 AND revision = ?4"
        };
        let mut values = vec![
            text(&owner.to_string()),
            JsValue::from(next.revision),
            text(&lists),
        ];
        if expected != 0 {
            values.push(JsValue::from(expected));
        }
        Ok(self.changes("watchlists_replace", sql, values).await? == 1)
    }
}
