//! The `StatsStore` port and an in-memory adapter for tests. The D1 adapter is in
//! `worker_entry::d1::intelligence`, over `intel_market_stats` in the market database.

use std::{
    collections::HashMap,
    sync::{Mutex, PoisonError},
};

use async_trait::async_trait;

use super::MarketStats;
use crate::{
    intelligence::{SourceId, source::SourceState, store::SourceStore},
    market::InstrumentId,
    store::{StoreError, StoreResult},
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

/// Statistics in memory, for tests.
#[derive(Default)]
pub struct MemoryStatsStore {
    inner: Mutex<Memory>,
}

#[derive(Default)]
struct Memory {
    stats: Vec<MarketStats>,
    states: HashMap<SourceId, SourceState>,
    failing: bool,
}

impl MemoryStatsStore {
    fn lock(&self) -> StoreResult<std::sync::MutexGuard<'_, Memory>> {
        let memory = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        if memory.failing {
            return Err(StoreError);
        }
        Ok(memory)
    }

    pub fn fail(&self, failing: bool) {
        self.inner
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .failing = failing;
    }

    pub fn get(&self, instrument: &InstrumentId) -> Option<MarketStats> {
        self.inner
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .stats
            .iter()
            .find(|stats| &stats.instrument == instrument)
            .cloned()
    }
}

#[async_trait]
impl SourceStore for MemoryStatsStore {
    async fn source_state(&self, source: SourceId) -> StoreResult<Option<SourceState>> {
        Ok(self.lock()?.states.get(&source).cloned())
    }

    async fn save_state(&self, state: &SourceState) -> StoreResult<()> {
        self.lock()?.states.insert(state.source, state.clone());
        Ok(())
    }
}

#[async_trait]
impl StatsStore for MemoryStatsStore {
    async fn save(&self, state: &SourceState, stats: Option<&MarketStats>) -> StoreResult<()> {
        let mut memory = self.lock()?;
        if let Some(stats) = stats {
            memory
                .stats
                .retain(|known| known.instrument != stats.instrument);
            memory.stats.push(stats.clone());
        }
        memory.states.insert(state.source, state.clone());
        Ok(())
    }

    async fn all(&self) -> StoreResult<Vec<MarketStats>> {
        Ok(self.lock()?.stats.clone())
    }
}
