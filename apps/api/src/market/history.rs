//! Stored market data: the catalog as Dexera last listed it, and candle history. Providers keep
//! a limited window (Hyperliquid, the latest 5,000 candles per interval), so the ingester copies
//! closed candles here and charts read back further than the provider can. The stored catalog
//! also keeps markets the provider stopped listing, so their history stays readable.
//!
//! The `MarketStore` port, its records and an in-memory adapter for tests. The D1 adapter lives
//! in `worker_entry`, over its own database (`MARKET_DB`) so the account database stays small.

use std::{
    collections::{BTreeMap, HashMap},
    sync::{Mutex, PoisonError},
    time::Duration,
};

use async_trait::async_trait;

use super::{Candle, Instrument, InstrumentId, Interval};
use crate::{
    clock::{Timestamp, days},
    store::StoreResult,
};

/// Candles of the short intervals are kept this long; longer intervals are kept for good.
pub const SHORT_RETENTION: Duration = days(90);

/// How long candles of `interval` are kept, or None for good.
pub const fn retention(interval: Interval) -> Option<Duration> {
    match interval {
        Interval::OneMinute | Interval::FiveMinutes | Interval::FifteenMinutes => {
            Some(SHORT_RETENTION)
        }
        Interval::OneHour | Interval::FourHours | Interval::OneDay => None,
    }
}

/// A market Dexera lists or once listed.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredInstrument {
    pub instrument: Instrument,
    /// The name the provider's requests use for it, such as `@107`.
    pub coin: String,
    /// Order in the catalog, for listed markets.
    pub position: u32,
    pub listed: bool,
    /// When the market was first listed.
    pub listed_at: Timestamp,
    /// Since when a listed spot market's volume has been below the level that keeps it listed.
    pub low_volume_since: Option<Timestamp>,
    /// When the market stopped being listed.
    pub delisted_at: Option<Timestamp>,
}

/// A market that stopped being listed, and when.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Delisting {
    pub instrument: InstrumentId,
    pub at: Timestamp,
}

/// When the ingester last copied an instrument's candles of one interval.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncRecord {
    pub instrument: InstrumentId,
    pub interval: Interval,
    pub synced_at: Timestamp,
}

#[async_trait]
pub trait MarketStore: Send + Sync {
    /// Every stored market: listed ones by position, then the others.
    async fn instruments(&self) -> StoreResult<Vec<StoredInstrument>>;

    /// Inserts or replaces each record, by instrument id.
    async fn save_instruments(&self, records: &[StoredInstrument]) -> StoreResult<()>;

    /// The latest `limit` candles that open in `[start, end]`, oldest first.
    async fn candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        start: Timestamp,
        end: Timestamp,
        limit: u32,
    ) -> StoreResult<Vec<Candle>>;

    async fn syncs(&self) -> StoreResult<Vec<SyncRecord>>;

    /// In one write: inserts or replaces `candles` by open time, records the sync at
    /// `synced_at`, and deletes the pair's candles that open before `expire_before`.
    async fn save_candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        candles: &[Candle],
        synced_at: Timestamp,
        expire_before: Option<Timestamp>,
    ) -> StoreResult<()>;

    /// Deletes the pair's candles that open before `before`.
    async fn delete_candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        before: Timestamp,
    ) -> StoreResult<()>;
}

/// Deletes candles past their retention for markets no longer listed. Listed markets' candles
/// expire as the ingester writes them. Run by the daily cron.
pub async fn expire_delisted(store: &dyn MarketStore, now: Timestamp) -> StoreResult<()> {
    for record in store
        .instruments()
        .await?
        .iter()
        .filter(|record| !record.listed)
    {
        for &interval in Interval::ALL {
            if let Some(keep) = retention(interval) {
                store
                    .delete_candles(&record.instrument.id, interval, now - keep)
                    .await?;
            }
        }
    }
    Ok(())
}

type Pair = (InstrumentId, Interval);

#[derive(Default)]
struct MemoryState {
    instruments: Vec<StoredInstrument>,
    candles: HashMap<Pair, BTreeMap<i64, Candle>>,
    syncs: HashMap<Pair, Timestamp>,
}

/// In-memory `MarketStore` for tests.
#[derive(Default)]
pub struct MemoryMarketStore(Mutex<MemoryState>);

impl MemoryMarketStore {
    fn state(&self) -> std::sync::MutexGuard<'_, MemoryState> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Every stored candle of the pair, oldest first.
    pub fn stored(&self, id: &InstrumentId, interval: Interval) -> Vec<Candle> {
        self.state()
            .candles
            .get(&(id.clone(), interval))
            .map(|candles| candles.values().copied().collect())
            .unwrap_or_default()
    }
}

#[async_trait]
impl MarketStore for MemoryMarketStore {
    async fn instruments(&self) -> StoreResult<Vec<StoredInstrument>> {
        let mut records = self.state().instruments.clone();
        records.sort_by_key(|record| (!record.listed, record.position));
        Ok(records)
    }

    async fn save_instruments(&self, records: &[StoredInstrument]) -> StoreResult<()> {
        let mut state = self.state();
        for record in records {
            state
                .instruments
                .retain(|stored| stored.instrument.id != record.instrument.id);
            state.instruments.push(record.clone());
        }
        Ok(())
    }

    async fn candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        start: Timestamp,
        end: Timestamp,
        limit: u32,
    ) -> StoreResult<Vec<Candle>> {
        let state = self.state();
        let Some(candles) = state.candles.get(&(id.clone(), interval)) else {
            return Ok(Vec::new());
        };
        let mut found: Vec<Candle> = candles
            .range(start.unix_ms()..=end.unix_ms())
            .rev()
            .take(limit as usize)
            .map(|(_, candle)| *candle)
            .collect();
        found.reverse();
        Ok(found)
    }

    async fn syncs(&self) -> StoreResult<Vec<SyncRecord>> {
        Ok(self
            .state()
            .syncs
            .iter()
            .map(|((id, interval), at)| SyncRecord {
                instrument: id.clone(),
                interval: *interval,
                synced_at: *at,
            })
            .collect())
    }

    async fn save_candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        candles: &[Candle],
        synced_at: Timestamp,
        expire_before: Option<Timestamp>,
    ) -> StoreResult<()> {
        let mut state = self.state();
        let pair = (id.clone(), interval);
        let stored = state.candles.entry(pair.clone()).or_default();
        for candle in candles {
            stored.insert(candle.time_ms.unix_ms(), *candle);
        }
        if let Some(before) = expire_before {
            stored.retain(|time, _| *time >= before.unix_ms());
        }
        state.syncs.insert(pair, synced_at);
        Ok(())
    }

    async fn delete_candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        before: Timestamp,
    ) -> StoreResult<()> {
        if let Some(stored) = self.state().candles.get_mut(&(id.clone(), interval)) {
            stored.retain(|time, _| *time >= before.unix_ms());
        }
        Ok(())
    }
}
