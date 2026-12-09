//! The `FundingStore` port and an in-memory adapter for tests. The D1 adapter is in
//! `worker_entry::d1::intelligence`, over `intel_funding` in the market database: one row per
//! market, its hourly rates and its summary in separate columns so the overview reads summaries
//! only.

use async_trait::async_trait;

use super::{FundingSeries, FundingSummary};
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
pub trait FundingStore: SourceStore {
    /// The market's rates and summary, when it was read.
    async fn history(
        &self,
        instrument: &InstrumentId,
    ) -> StoreResult<Option<(FundingSeries, FundingSummary)>>;
    /// Replaces the market's rates and summary, when there are any, and records the source's
    /// `state`, in one batch.
    async fn save(
        &self,
        state: &SourceState,
        record: Option<(&FundingSeries, &FundingSummary)>,
    ) -> StoreResult<()>;
    /// Every market's summary, at most `MAX_MARKETS`.
    async fn summaries(&self) -> StoreResult<Vec<FundingSummary>>;
}

/// Funding and source states in memory, for tests.
pub type MemoryFundingStore = MemorySourceStore<Vec<(FundingSeries, FundingSummary)>>;

#[async_trait]
impl FundingStore for MemoryFundingStore {
    async fn history(
        &self,
        instrument: &InstrumentId,
    ) -> StoreResult<Option<(FundingSeries, FundingSummary)>> {
        Ok(self
            .lock()?
            .items
            .iter()
            .find(|(series, _)| &series.instrument == instrument)
            .cloned())
    }

    async fn save(
        &self,
        state: &SourceState,
        record: Option<(&FundingSeries, &FundingSummary)>,
    ) -> StoreResult<()> {
        let mut memory = self.lock()?;
        if let Some((series, summary)) = record {
            memory
                .items
                .retain(|(known, _)| known.instrument != series.instrument);
            memory.items.push((series.clone(), summary.clone()));
        }
        MemorySourceStore::record(&mut memory, state);
        Ok(())
    }

    async fn summaries(&self) -> StoreResult<Vec<FundingSummary>> {
        Ok(self
            .lock()?
            .items
            .iter()
            .map(|(_, summary)| summary.clone())
            .collect())
    }
}
