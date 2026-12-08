//! The `PositioningStore` port and an in-memory adapter for tests. The D1 adapter is in
//! `worker_entry::d1::intelligence`, over `cot_reports` in the market database; the statements
//! are in `intelligence::sql`.

use async_trait::async_trait;

use super::ReportRow;
use crate::{
    clock::CivilDate,
    intelligence::{
        source::SourceState,
        store::{MemorySourceStore, SourceStore},
    },
    store::StoreResult,
};

/// Stored weeks a read returns at most: every market's `KEPT_WEEKS`, with room.
pub const MAX_ROWS: u32 = 4_000;

#[async_trait]
pub trait PositioningStore: SourceStore {
    /// Stores `rows` and the source's `state` in one batch. A stored week is replaced only when
    /// its figures changed (a revision).
    async fn save(&self, state: &SourceState, rows: &[ReportRow]) -> StoreResult<()>;
    /// Every week from `since`, by market then date, at most `MAX_ROWS`.
    async fn weeks(&self, since: CivilDate) -> StoreResult<Vec<ReportRow>>;
    /// Deletes weeks before `before`.
    async fn expire(&self, before: CivilDate) -> StoreResult<()>;
}

/// Weeks and source states in memory, for tests.
pub type MemoryPositioningStore = MemorySourceStore<Vec<ReportRow>>;

#[async_trait]
impl PositioningStore for MemoryPositioningStore {
    async fn save(&self, state: &SourceState, rows: &[ReportRow]) -> StoreResult<()> {
        let mut memory = self.lock()?;
        for row in rows {
            memory.items.retain(|known| known.key() != row.key());
            memory.items.push(row.clone());
        }
        memory
            .items
            .sort_by_key(|row| (row.market.index(), row.report_date));
        MemorySourceStore::record(&mut memory, state);
        Ok(())
    }

    async fn weeks(&self, since: CivilDate) -> StoreResult<Vec<ReportRow>> {
        Ok(self
            .lock()?
            .items
            .iter()
            .filter(|row| row.report_date >= since)
            .take(MAX_ROWS as usize)
            .cloned()
            .collect())
    }

    async fn expire(&self, before: CivilDate) -> StoreResult<()> {
        self.lock()?.items.retain(|row| row.report_date >= before);
        Ok(())
    }
}
