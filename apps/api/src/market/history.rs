//! Stored market data: the catalog as Dexera last listed it, and candle history. Providers keep
//! a limited window (Hyperliquid, the latest 5,000 candles per interval), so the ingester copies
//! closed candles here and charts read back further than the provider can. The stored catalog
//! also keeps markets the provider stopped listing, so their history stays readable.
//!
//! `HistoryMode` chooses which intervals are stored and how many rows a run may write.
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

/// How much history the ingester stores, set by `MARKET_HISTORY` to fit the D1 plan. Rows
/// written count against one daily limit for the whole Cloudflare account, the account
/// database included, so each run writes at most `row_budget` rows. Retention is the same in
/// every mode (`retention`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum HistoryMode {
    /// For D1's free plan (100,000 rows written a day): the 1 hour, 4 hour and 1 day candles,
    /// about 11,000 rows a day for about 195 markets and never more than 43,200. Shorter
    /// intervals come from Hyperliquid alone, which keeps 3.5 (1m), 17 (5m) and 52 (15m) days.
    #[default]
    Lean,
    /// For the Workers Paid plan: every interval, about 360,000 rows a day and never more than
    /// 1.44 million, plus as many deleted by `expire` once the short intervals' 90 days fill.
    Full,
}

impl HistoryMode {
    pub const LEAN: &str = "lean";
    pub const FULL: &str = "full";

    /// Whether the ingester copies candles of `interval`.
    pub const fn stores(self, interval: Interval) -> bool {
        match self {
            Self::Full => true,
            Self::Lean => matches!(
                interval,
                Interval::OneHour | Interval::FourHours | Interval::OneDay
            ),
        }
    }

    /// Candle and sync rows one ingester run may write. The cron runs it once a minute.
    pub const fn row_budget(self) -> usize {
        match self {
            Self::Lean => 30,
            Self::Full => 1_000,
        }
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

    /// In one write: inserts or replaces `candles` by open time and records the sync at
    /// `synced_at`.
    async fn save_candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        candles: &[Candle],
        synced_at: Timestamp,
    ) -> StoreResult<()>;

    /// Deletes every stored market's candles of `interval` that open before `before`.
    async fn delete_candles(&self, interval: Interval, before: Timestamp) -> StoreResult<()>;
}

/// Deletes every market's candles past their retention, listed or not, whatever the
/// `HistoryMode` stores now. Run by the daily cron, so each run deletes about a day's worth.
pub async fn expire(store: &dyn MarketStore, now: Timestamp) -> StoreResult<()> {
    for &interval in Interval::ALL {
        if let Some(keep) = retention(interval) {
            store.delete_candles(interval, now - keep).await?;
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
    ) -> StoreResult<()> {
        let mut state = self.state();
        let pair = (id.clone(), interval);
        let stored = state.candles.entry(pair.clone()).or_default();
        for candle in candles {
            stored.insert(candle.time_ms.unix_ms(), *candle);
        }
        state.syncs.insert(pair, synced_at);
        Ok(())
    }

    async fn delete_candles(&self, interval: Interval, before: Timestamp) -> StoreResult<()> {
        for ((_, stored_interval), stored) in &mut self.state().candles {
            if *stored_interval == interval {
                stored.retain(|time, _| *time >= before.unix_ms());
            }
        }
        Ok(())
    }
}
