//! The `PositioningStore` port and an in-memory adapter for tests. The D1 adapter is in
//! `worker_entry::d1::intelligence`, over `cot_reports` in the market database; the statements
//! are in `intelligence::sql`.

use std::{
    collections::HashMap,
    sync::{Mutex, PoisonError},
};

use async_trait::async_trait;

use super::ReportRow;
use crate::{
    clock::Timestamp,
    intelligence::{SourceId, source::SourceState, store::SourceStore},
    store::{StoreError, StoreResult},
};

/// Stored weeks a read returns at most: every market's `KEPT_WEEKS`, with room.
pub const MAX_ROWS: u32 = 4_000;

#[async_trait]
pub trait PositioningStore: SourceStore {
    /// Stores `rows` and the source's `state` in one batch. A stored week is replaced only when
    /// its figures changed (a revision).
    async fn save(&self, state: &SourceState, rows: &[ReportRow]) -> StoreResult<()>;
    /// Every week from `since`, by market then date, at most `MAX_ROWS`.
    async fn weeks(&self, since: Timestamp) -> StoreResult<Vec<ReportRow>>;
    /// Deletes weeks before `before`.
    async fn expire(&self, before: Timestamp) -> StoreResult<()>;
}

/// Weeks and source states in memory, for tests.
#[derive(Default)]
pub struct MemoryPositioningStore {
    inner: Mutex<Memory>,
}

#[derive(Default)]
struct Memory {
    rows: Vec<ReportRow>,
    states: HashMap<SourceId, SourceState>,
    failing: bool,
}

impl MemoryPositioningStore {
    fn lock(&self) -> StoreResult<std::sync::MutexGuard<'_, Memory>> {
        let memory = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        if memory.failing {
            return Err(StoreError);
        }
        Ok(memory)
    }

    /// Makes every later call fail, or work again.
    pub fn fail(&self, failing: bool) {
        self.inner
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .failing = failing;
    }

    pub fn len(&self) -> usize {
        self.inner
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .rows
            .len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

#[async_trait]
impl SourceStore for MemoryPositioningStore {
    async fn source_state(&self, source: SourceId) -> StoreResult<Option<SourceState>> {
        Ok(self.lock()?.states.get(&source).cloned())
    }

    async fn save_state(&self, state: &SourceState) -> StoreResult<()> {
        self.lock()?.states.insert(state.source, state.clone());
        Ok(())
    }
}

#[async_trait]
impl PositioningStore for MemoryPositioningStore {
    async fn save(&self, state: &SourceState, rows: &[ReportRow]) -> StoreResult<()> {
        let mut memory = self.lock()?;
        for row in rows {
            memory.rows.retain(|known| known.key() != row.key());
            memory.rows.push(row.clone());
        }
        memory
            .rows
            .sort_by_key(|row| (row.market.index(), row.report_date));
        memory.states.insert(state.source, state.clone());
        Ok(())
    }

    async fn weeks(&self, since: Timestamp) -> StoreResult<Vec<ReportRow>> {
        Ok(self
            .lock()?
            .rows
            .iter()
            .filter(|row| row.report_date >= since)
            .take(MAX_ROWS as usize)
            .cloned()
            .collect())
    }

    async fn expire(&self, before: Timestamp) -> StoreResult<()> {
        self.lock()?.rows.retain(|row| row.report_date >= before);
        Ok(())
    }
}
