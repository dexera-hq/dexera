//! The `StatsStore` port and an in-memory adapter for tests. The D1 adapter is in
//! `worker_entry::d1::intelligence`, over `intel_market_stats` in the market database.

use async_trait::async_trait;

use super::MarketStats;
use crate::{
    intelligence::{
        source::SourceState,
        store::{MemorySourceStore, SourceStore},
    },
    market::InstrumentId,
    store::StoreResult,
};

/// Markets a read returns at most: every tracked one, with room.
pub const MAX_MARKETS: u32 = 200;

#[async_trait]
pub trait StatsStore: SourceStore {
    /// Replaces the market's statistics, when there are any, and records the source's `state`, in
    /// one batch.
    async fn save(&self, state: &SourceState, stats: Option<&MarketStats>) -> StoreResult<()>;
    /// Every market's, at most `MAX_MARKETS`.
    async fn all(&self) -> StoreResult<Vec<MarketStats>>;
}

/// Statistics and source states in memory, for tests.
pub type MemoryStatsStore = MemorySourceStore<Vec<MarketStats>>;

impl MemoryStatsStore {
    pub fn get(&self, instrument: &InstrumentId) -> Option<MarketStats> {
        self.inspect(|stats| {
            stats
                .iter()
                .find(|stats| &stats.instrument == instrument)
                .cloned()
        })
    }
}

#[async_trait]
impl StatsStore for MemoryStatsStore {
    async fn save(&self, state: &SourceState, stats: Option<&MarketStats>) -> StoreResult<()> {
        let mut memory = self.lock()?;
        if let Some(stats) = stats {
            memory
                .items
                .retain(|known| known.instrument != stats.instrument);
            memory.items.push(stats.clone());
        }
        MemorySourceStore::record(&mut memory, state);
        Ok(())
    }

    async fn all(&self) -> StoreResult<Vec<MarketStats>> {
        Ok(self.lock()?.items.clone())
    }
}
