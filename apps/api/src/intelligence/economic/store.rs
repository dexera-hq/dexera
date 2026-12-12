//! Storage port for economic calendar occurrences, plus an in-memory store for tests.

use std::sync::{Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;

use super::{CountryCurrency, EconomicSector, StoredEconomicEvent};
use crate::{
    clock::{Span, Timestamp},
    intelligence::{SourceId, calendar::EventImportance, source::SourceState, store::SourceStore},
    store::StoreResult,
};

/// Filter parameters for reading stored economic occurrences.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct EconomicFilter {
    /// Uppercase ISO2 country codes; empty means all countries.
    pub countries: Vec<String>,
    /// Importance levels; empty means all levels.
    pub importance: Vec<EventImportance>,
    /// Macro sectors; empty means all sectors.
    pub sectors: Vec<EconomicSector>,
}

impl EconomicFilter {
    pub fn matches(&self, event: &StoredEconomicEvent) -> bool {
        (self.countries.is_empty() || self.countries.iter().any(|c| c == &event.country))
            && (self.importance.is_empty() || self.importance.contains(&event.importance))
            && (self.sectors.is_empty() || self.sectors.contains(&event.sector))
    }
}

/// Economic calendar storage port (`D1Store` in the Worker, `MemoryEconomicStore` in tests).
#[async_trait]
pub trait EconomicStore: SourceStore {
    /// Upserts `events` and saves `state` in one batch.
    async fn save(&self, state: &SourceState, events: &[StoredEconomicEvent]) -> StoreResult<()>;

    /// Occurrences in `span` matching `filter`, ordered by `(at_ms, id)`, at most `limit`.
    async fn events(
        &self,
        span: Span,
        filter: &EconomicFilter,
        limit: usize,
    ) -> StoreResult<Vec<StoredEconomicEvent>>;

    /// Occurrences of series `event_id`, newest first, at most `limit`.
    async fn history(&self, event_id: &str, limit: usize) -> StoreResult<Vec<StoredEconomicEvent>>;

    /// Distinct `(country, currency)` pairs present in storage.
    async fn countries(&self) -> StoreResult<Vec<CountryCurrency>>;

    /// Deletes occurrences older than `before`.
    async fn expire(&self, before: Timestamp) -> StoreResult<()>;
}

/// In-memory `EconomicStore` for unit and integration tests.
#[derive(Default)]
pub struct MemoryEconomicStore {
    state: Mutex<Option<SourceState>>,
    events: Mutex<Vec<StoredEconomicEvent>>,
}

impl MemoryEconomicStore {
    fn state(&self) -> MutexGuard<'_, Option<SourceState>> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn events(&self) -> MutexGuard<'_, Vec<StoredEconomicEvent>> {
        self.events.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn count(&self) -> usize {
        self.events().len()
    }
}

#[async_trait]
impl SourceStore for MemoryEconomicStore {
    async fn source_state(&self, source: SourceId) -> StoreResult<Option<SourceState>> {
        Ok(self
            .state()
            .as_ref()
            .filter(|state| state.source == source)
            .cloned())
    }
}

#[async_trait]
impl EconomicStore for MemoryEconomicStore {
    async fn save(&self, state: &SourceState, events: &[StoredEconomicEvent]) -> StoreResult<()> {
        let mut stored = self.events();
        for event in events {
            if let Some(existing) = stored.iter_mut().find(|item| item.id == event.id) {
                *existing = event.clone();
            } else {
                stored.push(event.clone());
            }
        }
        *self.state() = Some(state.clone());
        Ok(())
    }

    async fn events(
        &self,
        span: Span,
        filter: &EconomicFilter,
        limit: usize,
    ) -> StoreResult<Vec<StoredEconomicEvent>> {
        let mut matched: Vec<StoredEconomicEvent> = self
            .events()
            .iter()
            .filter(|event| span.contains(event.at_ms) && filter.matches(event))
            .cloned()
            .collect();
        matched.sort_by(|left, right| {
            left.at_ms
                .cmp(&right.at_ms)
                .then_with(|| left.id.cmp(&right.id))
        });
        matched.truncate(limit);
        Ok(matched)
    }

    async fn history(&self, event_id: &str, limit: usize) -> StoreResult<Vec<StoredEconomicEvent>> {
        let mut matched: Vec<StoredEconomicEvent> = self
            .events()
            .iter()
            .filter(|event| event.event_id == event_id)
            .cloned()
            .collect();
        matched.sort_by(|left, right| {
            right
                .at_ms
                .cmp(&left.at_ms)
                .then_with(|| right.id.cmp(&left.id))
        });
        matched.truncate(limit);
        Ok(matched)
    }

    async fn countries(&self) -> StoreResult<Vec<CountryCurrency>> {
        let mut pairs: Vec<CountryCurrency> = self
            .events()
            .iter()
            .map(|event| CountryCurrency {
                country: event.country.clone(),
                currency: event.currency.clone(),
            })
            .collect();
        pairs.sort();
        pairs.dedup();
        Ok(pairs)
    }

    async fn expire(&self, before: Timestamp) -> StoreResult<()> {
        self.events().retain(|event| event.at_ms >= before);
        Ok(())
    }
}
