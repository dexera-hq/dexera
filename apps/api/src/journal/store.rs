//! The journal store port and memory adapter. Every operation names its owner.
use super::{JournalEntry, MAX_ENTRIES};
use crate::store::JournalVersionId as Version;
use crate::store::{AccountId, StoreError, StoreResult, WalletId};
use async_trait::async_trait;
use std::{collections::HashMap, sync::Mutex};

#[async_trait]
pub trait JournalStore: Send + Sync {
    async fn list(&self, owner: AccountId) -> StoreResult<Vec<JournalEntry>>;
    async fn get(
        &self,
        owner: AccountId,
        wallet: WalletId,
        number: u32,
    ) -> StoreResult<Option<JournalEntry>>;
    /// False when a different version won, capacity was reached, or the wallet was removed.
    async fn save(
        &self,
        owner: AccountId,
        expected: Option<Version>,
        entry: &JournalEntry,
    ) -> StoreResult<bool>;
    async fn delete(
        &self,
        owner: AccountId,
        wallet: WalletId,
        number: u32,
        version: Version,
    ) -> StoreResult<bool>;
}
#[derive(Default)]
struct Memory {
    entries: HashMap<(AccountId, WalletId, u32), JournalEntry>,
    unavailable: bool,
}
#[derive(Default)]
pub struct MemoryJournalStore(Mutex<Memory>);
impl MemoryJournalStore {
    pub fn set_unavailable(&self, unavailable: bool) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).unavailable = unavailable;
    }
}
#[async_trait]
impl JournalStore for MemoryJournalStore {
    async fn list(&self, owner: AccountId) -> StoreResult<Vec<JournalEntry>> {
        let state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if state.unavailable {
            return Err(StoreError);
        }
        let mut entries: Vec<_> = state
            .entries
            .iter()
            .filter(|((id, ..), _)| *id == owner)
            .map(|(_, entry)| entry.clone())
            .collect();
        entries.sort_by(|a, b| {
            b.updated_at_ms
                .cmp(&a.updated_at_ms)
                .then_with(|| {
                    a.trade
                        .wallet_id
                        .to_string()
                        .cmp(&b.trade.wallet_id.to_string())
                })
                .then_with(|| a.trade.trade_number.cmp(&b.trade.trade_number))
        });
        Ok(entries)
    }
    async fn get(
        &self,
        owner: AccountId,
        wallet: WalletId,
        number: u32,
    ) -> StoreResult<Option<JournalEntry>> {
        let state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if state.unavailable {
            return Err(StoreError);
        }
        Ok(state.entries.get(&(owner, wallet, number)).cloned())
    }
    async fn save(
        &self,
        owner: AccountId,
        expected: Option<Version>,
        entry: &JournalEntry,
    ) -> StoreResult<bool> {
        let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if state.unavailable {
            return Err(StoreError);
        }
        let key = (owner, entry.trade.wallet_id, entry.trade.trade_number);
        let old = state.entries.get(&key);
        if old.map(|old| old.version) != expected {
            return Ok(false);
        }
        if old.is_none()
            && state.entries.keys().filter(|(id, ..)| *id == owner).count() >= MAX_ENTRIES
        {
            return Ok(false);
        }
        state.entries.insert(key, entry.clone());
        Ok(true)
    }
    async fn delete(
        &self,
        owner: AccountId,
        wallet: WalletId,
        number: u32,
        version: Version,
    ) -> StoreResult<bool> {
        let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if state.unavailable {
            return Err(StoreError);
        }
        let key = (owner, wallet, number);
        if state.entries.get(&key).map(|entry| entry.version) != Some(version) {
            return Ok(false);
        }
        state.entries.remove(&key);
        Ok(true)
    }
}
