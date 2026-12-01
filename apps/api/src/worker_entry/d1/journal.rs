//! Journal records in D1. The captured trade is serialized only by the Rust domain.
use super::{D1Store, number, optional_text, text, time};
use crate::store::JournalVersionId as Version;
use crate::{
    clock::Timestamp,
    journal::{JournalEntry, MAX_ENTRIES, sql, store::JournalStore},
    store::{AccountId, StoreError, StoreResult, WalletId},
};
use async_trait::async_trait;
use serde::Deserialize;
#[derive(Deserialize)]
struct Row {
    wallet_id: String,
    trade_number: u32,
    version: String,
    notes: String,
    tags: String,
    trade: String,
    recorded_at: i64,
    updated_at: i64,
}
impl Row {
    fn entry(self) -> StoreResult<JournalEntry> {
        let entry = JournalEntry {
            version: Version::parse(&self.version).ok_or(StoreError)?,
            notes: self.notes,
            tags: serde_json::from_str(&self.tags).map_err(|_| StoreError)?,
            trade: serde_json::from_str(&self.trade).map_err(|_| StoreError)?,
            recorded_at_ms: Timestamp::from_unix_ms(self.recorded_at),
            updated_at_ms: Timestamp::from_unix_ms(self.updated_at),
        };
        if entry.trade.wallet_id.to_string() != self.wallet_id
            || entry.trade.trade_number != self.trade_number
        {
            return Err(StoreError);
        }
        Ok(entry)
    }
}
#[async_trait]
impl JournalStore for D1Store {
    async fn list(&self, owner: AccountId) -> StoreResult<Vec<JournalEntry>> {
        self.all::<Row>(
            "journal_list",
            sql::LIST,
            vec![text(&owner.to_string()), number(MAX_ENTRIES as i64)],
        )
        .await?
        .into_iter()
        .map(Row::entry)
        .collect()
    }
    async fn get(
        &self,
        owner: AccountId,
        wallet: WalletId,
        trade: u32,
    ) -> StoreResult<Option<JournalEntry>> {
        self.all::<Row>(
            "journal_get",
            sql::GET,
            vec![
                text(&owner.to_string()),
                text(&wallet.to_string()),
                number(trade),
            ],
        )
        .await?
        .into_iter()
        .next()
        .map(Row::entry)
        .transpose()
    }
    async fn save(
        &self,
        owner: AccountId,
        expected: Option<Version>,
        entry: &JournalEntry,
    ) -> StoreResult<bool> {
        let expected = expected.map(|value| value.to_string());
        let values = vec![
            text(&owner.to_string()),
            text(&entry.trade.wallet_id.to_string()),
            number(entry.trade.trade_number),
            text(&entry.version.to_string()),
            text(&entry.notes),
            text(&serde_json::to_string(&entry.tags).map_err(|_| StoreError)?),
            text(&serde_json::to_string(&entry.trade).map_err(|_| StoreError)?),
            time(entry.recorded_at_ms),
            time(entry.updated_at_ms),
            optional_text(expected.as_deref()),
            number(MAX_ENTRIES as i64),
        ];
        Ok(self.changes("journal_save", sql::SAVE, values).await? == 1)
    }
    async fn delete(
        &self,
        owner: AccountId,
        wallet: WalletId,
        trade: u32,
        version: Version,
    ) -> StoreResult<bool> {
        Ok(self
            .changes(
                "journal_delete",
                sql::DELETE,
                vec![
                    text(&owner.to_string()),
                    text(&wallet.to_string()),
                    number(trade),
                    text(&version.to_string()),
                ],
            )
            .await?
            == 1)
    }
}
