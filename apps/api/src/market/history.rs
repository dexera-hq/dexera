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
    store::{CatalogVersion, StoreResult},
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

/// How much history the ingester stores, set by `MARKET_HISTORY` to fit its budget. Rows written
/// count against the market database's ledger (`budget::Ledger::MarketRows`), a daily share of
/// what Workers Paid includes a month, so each run writes at most `row_budget` rows. Retention is
/// the same in every mode (`retention`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum HistoryMode {
    /// The 1 hour, 4 hour and 1 day candles,
    /// about 11,000 rows a day for about 195 markets and never more than 43,200. Shorter
    /// intervals come from Hyperliquid alone, which keeps 3.5 (1m), 17 (5m) and 52 (15m) days.
    #[default]
    Lean,
    /// Every interval, about 360,000 rows a day and never more than 1.44 million, plus as many
    /// deleted by `expire` once the short intervals' 90 days fill. Its worst case is more than the
    /// market database's daily write budget (`budget::Ledger::daily_budget`).
    Full,
}

impl HistoryMode {
    pub const LEAN: &str = "lean";
    pub const FULL: &str = "full";

    /// The name it is set and stored by.
    pub const fn label(self) -> &'static str {
        match self {
            Self::Lean => Self::LEAN,
            Self::Full => Self::FULL,
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        [Self::Lean, Self::Full]
            .into_iter()
            .find(|mode| mode.label() == value)
    }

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

/// The one row that says whether the rest has to be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MarketState {
    /// Moves on with every change to the stored catalog.
    pub catalog: CatalogVersion,
    /// The mode whose every listed market and interval has a sync record, so `due_syncs` finds
    /// every copy that is due. None while some may never have been copied.
    pub complete: Option<HistoryMode>,
}

/// A copy that is due: the market, the interval and when it was last copied, if ever.
#[derive(Debug, Clone, PartialEq)]
pub struct DueCopy {
    pub synced_at: Option<Timestamp>,
    pub record: StoredInstrument,
    pub interval: Interval,
}

/// Queries reading the stored catalog takes: the state and, when it changed, every instrument.
pub const CATALOG_QUERIES: u32 = 2;

#[async_trait]
pub trait MarketStore: Send + Sync {
    async fn state(&self) -> StoreResult<MarketState>;

    /// Records that every listed market and interval of `mode` has a sync record, unless the
    /// catalog has moved on from `catalog`, where that was found.
    async fn set_complete(&self, mode: HistoryMode, catalog: CatalogVersion) -> StoreResult<()>;

    /// Forgets what `set_complete` recorded, so the next run checks every pair again.
    async fn recheck(&self) -> StoreResult<()>;

    /// Every stored market, in no particular order.
    async fn instruments(&self) -> StoreResult<Vec<StoredInstrument>>;

    /// The stored markets among `ids`, listed or not, in no particular order: one row each, for
    /// a reader that needs a few markets rather than the catalog (the alert job).
    async fn instruments_of(&self, ids: &[InstrumentId]) -> StoreResult<Vec<StoredInstrument>>;

    /// Whether any market is stored: false only before the ingester's first catalog. Reads one
    /// row, so a reader whose markets are not stored can tell that from no catalog at all.
    async fn has_instruments(&self) -> StoreResult<bool>;

    /// In one write: inserts or replaces each record, by instrument id, moves the catalog on and,
    /// when markets are newly `gained`, forgets that every pair has a sync record.
    async fn save_instruments(&self, records: &[StoredInstrument], gained: bool)
    -> StoreResult<()>;

    /// For each interval and time: up to `limit` listed markets last copied at that time or
    /// before, oldest first. Markets never copied have no record and are left out.
    async fn due_syncs(
        &self,
        intervals: &[(Interval, Timestamp)],
        limit: u32,
    ) -> StoreResult<Vec<DueCopy>>;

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

    /// Deletes at most `limit` of the stored markets' candles of `interval` that open before
    /// `before`, and returns how many it deleted.
    async fn delete_candles(
        &self,
        interval: Interval,
        before: Timestamp,
        limit: usize,
    ) -> StoreResult<usize>;
}

/// Whether candles past their retention are left after an `expire`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Expiry {
    /// None are left.
    Done,
    /// Some may be left: a chunk was full.
    Pending,
}

/// Deletes at most `chunk` of each interval's candles past their retention, for every market,
/// listed or not, whatever the `HistoryMode` stores now. The daily cleanup calls it until it is
/// `Expiry::Done` or its ledger is spent, so a backlog takes as many days as the ledger needs.
/// Once none are left, the next sync checks every pair: should one have been missed, its copies
/// start again within a day.
pub async fn expire(store: &dyn MarketStore, now: Timestamp, chunk: usize) -> StoreResult<Expiry> {
    let mut expiry = Expiry::Done;
    for &interval in Interval::ALL {
        if let Some(keep) = retention(interval)
            && store.delete_candles(interval, now - keep, chunk).await? >= chunk
        {
            expiry = Expiry::Pending;
        }
    }
    if expiry == Expiry::Done {
        store.recheck().await?;
    }
    Ok(expiry)
}

type Pair = (InstrumentId, Interval);

/// How often everything was read.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct FullReads {
    pub catalog: usize,
    pub syncs: usize,
}

#[derive(Default)]
struct MemoryState {
    instruments: Vec<StoredInstrument>,
    candles: HashMap<Pair, BTreeMap<i64, Candle>>,
    syncs: HashMap<Pair, Timestamp>,
    catalog: i64,
    complete: Option<HistoryMode>,
    full_reads: FullReads,
    /// `instruments_of` calls.
    targeted_reads: usize,
}

/// In-memory `MarketStore` for tests.
#[derive(Default)]
pub struct MemoryMarketStore(Mutex<MemoryState>);

impl MemoryMarketStore {
    fn lock(&self) -> std::sync::MutexGuard<'_, MemoryState> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// How often the whole catalog and every sync record were read.
    pub fn full_reads(&self) -> FullReads {
        self.lock().full_reads
    }

    /// How often some markets' rows were read (`instruments_of`).
    pub fn targeted_reads(&self) -> usize {
        self.lock().targeted_reads
    }

    /// Every stored candle of the pair, oldest first.
    pub fn stored(&self, id: &InstrumentId, interval: Interval) -> Vec<Candle> {
        self.lock()
            .candles
            .get(&(id.clone(), interval))
            .map(|candles| candles.values().copied().collect())
            .unwrap_or_default()
    }
}

#[async_trait]
impl MarketStore for MemoryMarketStore {
    async fn instruments(&self) -> StoreResult<Vec<StoredInstrument>> {
        let mut state = self.lock();
        state.full_reads.catalog += 1;
        Ok(state.instruments.clone())
    }

    async fn instruments_of(&self, ids: &[InstrumentId]) -> StoreResult<Vec<StoredInstrument>> {
        let mut state = self.lock();
        state.targeted_reads += 1;
        Ok(state
            .instruments
            .iter()
            .filter(|record| ids.contains(&record.instrument.id))
            .cloned()
            .collect())
    }

    async fn has_instruments(&self) -> StoreResult<bool> {
        Ok(!self.lock().instruments.is_empty())
    }

    async fn state(&self) -> StoreResult<MarketState> {
        let state = self.lock();
        Ok(MarketState {
            catalog: CatalogVersion::from_stored(state.catalog)?,
            complete: state.complete,
        })
    }

    async fn set_complete(&self, mode: HistoryMode, catalog: CatalogVersion) -> StoreResult<()> {
        let mut state = self.lock();
        if state.catalog == catalog.get() {
            state.complete = Some(mode);
        }
        Ok(())
    }

    async fn recheck(&self) -> StoreResult<()> {
        self.lock().complete = None;
        Ok(())
    }

    async fn due_syncs(
        &self,
        intervals: &[(Interval, Timestamp)],
        limit: u32,
    ) -> StoreResult<Vec<DueCopy>> {
        let state = self.lock();
        let mut due = Vec::new();
        for (interval, before) in intervals {
            let mut found: Vec<DueCopy> = state
                .instruments
                .iter()
                .filter(|record| record.listed)
                .filter_map(|record| {
                    let at = state
                        .syncs
                        .get(&(record.instrument.id.clone(), *interval))?;
                    (at <= before).then(|| DueCopy {
                        synced_at: Some(*at),
                        record: record.clone(),
                        interval: *interval,
                    })
                })
                .collect();
            found.sort_by_key(|copy| copy.synced_at);
            found.truncate(limit as usize);
            due.extend(found);
        }
        Ok(due)
    }

    async fn save_instruments(
        &self,
        records: &[StoredInstrument],
        gained: bool,
    ) -> StoreResult<()> {
        let mut state = self.lock();
        state.catalog += 1;
        if gained {
            state.complete = None;
        }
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
        let state = self.lock();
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
        let mut state = self.lock();
        state.full_reads.syncs += 1;
        Ok(state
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
        let mut state = self.lock();
        let pair = (id.clone(), interval);
        let stored = state.candles.entry(pair.clone()).or_default();
        for candle in candles {
            stored.insert(candle.time_ms.unix_ms(), *candle);
        }
        state.syncs.insert(pair, synced_at);
        Ok(())
    }

    async fn delete_candles(
        &self,
        interval: Interval,
        before: Timestamp,
        limit: usize,
    ) -> StoreResult<usize> {
        let mut deleted = 0;
        for ((_, stored_interval), stored) in &mut self.lock().candles {
            if *stored_interval != interval {
                continue;
            }
            while deleted < limit
                && let Some(entry) = stored.first_entry()
                && *entry.key() < before.unix_ms()
            {
                entry.remove();
                deleted += 1;
            }
        }
        Ok(deleted)
    }
}
