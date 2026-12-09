//! The `MeetingStore` port and an in-memory adapter for tests. The D1 adapter is in
//! `worker_entry::d1::intelligence`, over `intel_schedules` in the market database: one row per
//! bank, its meetings as JSON.

use async_trait::async_trait;

use super::{CentralBank, Meeting};
use crate::{
    intelligence::{
        source::SourceState,
        store::{MemorySourceStore, SourceStore},
    },
    store::StoreResult,
};

#[async_trait]
pub trait MeetingStore: SourceStore {
    /// Replaces `bank`'s meetings, when given, and records the source's `state`, in one batch.
    async fn save(
        &self,
        state: &SourceState,
        bank: CentralBank,
        meetings: Option<&[Meeting]>,
    ) -> StoreResult<()>;
    /// Every bank's meetings.
    async fn meetings(&self) -> StoreResult<Vec<Meeting>>;
}

/// Meetings and source states in memory, for tests.
pub type MemoryMeetingStore = MemorySourceStore<Vec<Meeting>>;

#[async_trait]
impl MeetingStore for MemoryMeetingStore {
    async fn save(
        &self,
        state: &SourceState,
        bank: CentralBank,
        meetings: Option<&[Meeting]>,
    ) -> StoreResult<()> {
        let mut memory = self.lock()?;
        if let Some(meetings) = meetings {
            memory.items.retain(|known| known.bank != bank);
            memory.items.extend(meetings.iter().copied());
        }
        MemorySourceStore::record(&mut memory, state);
        Ok(())
    }

    async fn meetings(&self) -> StoreResult<Vec<Meeting>> {
        Ok(self.lock()?.items.clone())
    }
}
