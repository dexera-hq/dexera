//! Market data from Hyperliquid, a perpetual and spot DEX whose public API needs no key and is
//! free to read.
//!
//! The adapter reads the info endpoint (`POST /info`) for the catalog, prices and candles, and
//! the WebSocket (`/ws`) for live updates. Every response is untrusted: it is parsed into the
//! types below and checked (finite, positive prices, consistent candles) before it becomes a
//! `market` value. The HTTP and WebSocket calls go through the `Transport` port, which the
//! Worker implements with `fetch` and an outbound WebSocket, and tests with recorded replies.
//!
//! Hyperliquid limits each IP to a weight budget per minute (allMids costs 2, other info
//! requests 20 or more), so reads are cached per isolate: the catalog and each market's
//! 24 hour statistics for a minute, mid prices for a second and 24 hour ranges for five
//! minutes. Only resolved values are cached. Workers refuse to share a pending request between
//! requests, so two requests that miss together both read.
//!
//! With a `MarketStore`, the catalog comes from storage (`catalog`, written by the ingester in
//! `sync`) and candle history combines stored candles with Hyperliquid's: older than Hyperliquid
//! keeps, or all of them when Hyperliquid cannot be read. Until the ingester has stored a
//! catalog, it is derived from Hyperliquid's markets. The alert job's `quotes` reads only the
//! stored rows of the markets it watches, the mid prices, and the statistics of the kinds of
//! market whose tickers it needs: the whole catalog and both statistics replies cost a run with
//! one alert most of its CPU time.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use async_trait::async_trait;
use futures_util::{
    FutureExt, StreamExt,
    future::{self, Either},
    stream::{self, BoxStream},
};
use serde::{
    Deserialize, Deserializer,
    de::{DeserializeOwned, IgnoredAny},
};
use serde_json::{Value, json};

use super::{
    Candle, DataSource, FUNDING_PAGE, FundingPage, FundingPoint, Instrument, InstrumentId,
    InstrumentKind, Interval, LastPrice, MarketData, MarketUpdate, PerpetualTicker, ProviderError,
    Quotes, Ticker, history::MarketStore, logo::LogoImage, next_funding,
};
use crate::clock::{Clock, Timer, Timestamp};
use catalog::{Entry, Listing, Snapshot};
pub use sync::{DELISTED_NOTICE_WINDOW, SYNC_BUDGET, SyncReport, cadence};

pub const INFO_URL: &str = "https://api.hyperliquid.xyz/info";
pub const WEBSOCKET_URL: &str = "wss://api.hyperliquid.xyz/ws";
/// Hyperliquid's API has no logos; its app loads them from here, as `<name>.svg`. The path is
/// not documented (ADR 0015).
pub const ICONS_URL: &str = "https://app.hyperliquid.xyz/coins/";
/// Sent on an idle WebSocket so the server keeps it open; it answers on the `pong` channel.
pub const PING: &str = r#"{"method":"ping"}"#;

pub const VENUE: &str = "Hyperliquid";
/// Perpetuals settle in USDC, and the catalog lists the spot markets quoted in it.
const QUOTE: &str = "USDC";
/// Hyperliquid keeps the latest 5,000 candles of each interval. Reads older than this many
/// candles back come from storage, leaving a margin for the window's edge.
const LIVE_CANDLES: i64 = 4_900;

const CATALOG_TTL: Duration = Duration::from_secs(60);
const MIDS_TTL: Duration = Duration::from_secs(1);
/// A logo, or that there is none, rarely changes. Only certain answers are kept.
const LOGO_TTL: Duration = Duration::from_secs(24 * 60 * 60);
/// Bytes of logos kept per isolate, which has 128 MiB in all. The whole catalog's fit.
const MAX_LOGO_CACHE: usize = 16 * 1024 * 1024;
const RANGE_TTL: Duration = Duration::from_secs(5 * 60);

/// The open time of the oldest candle of `interval` Hyperliquid still keeps at `now_ms`, give or
/// take the margin in `LIVE_CANDLES`. Older candles come from storage.
fn live_horizon(interval: Interval, now_ms: i64) -> i64 {
    interval.open_of(now_ms) - LIVE_CANDLES * interval.millis()
}

/// Live updates are sent once a second, carrying the latest state.
pub const STREAM_TICK: Duration = Duration::from_secs(1);
/// A stream that hears nothing from Hyperliquid for this long ends with an error; the market
/// context alone changes every few seconds.
pub const STREAM_SILENCE: Duration = Duration::from_secs(60);

/// How the adapter reaches Hyperliquid.
#[async_trait]
pub trait Transport: Send + Sync {
    /// Posts `request` to the info endpoint and returns the reply's body, which the adapter
    /// parses straight into the types it reads: building a generic JSON value first costs most
    /// of a catalog read's CPU. Failures (network, timeout, a non-success status) are logged and
    /// returned as `ProviderError`.
    async fn info(&self, request: Value) -> Result<String, ProviderError>;

    /// The icon file `name` of Hyperliquid's app (`ICONS_URL`), or None when it has no such icon.
    /// Failures are logged and returned as `ProviderError`.
    async fn icon(&self, name: &str) -> Result<Option<Vec<u8>>, ProviderError>;

    /// Opens a WebSocket, subscribes to each of `subscriptions` (the `subscription` objects of
    /// Hyperliquid's subscribe messages) and yields each text message. Ends with an error when
    /// the socket fails or closes. Dropping the stream closes the socket.
    fn subscribe(
        &self,
        subscriptions: Vec<Value>,
    ) -> BoxStream<'static, Result<String, ProviderError>>;
}

/// A price or amount, sent by Hyperliquid as a decimal string. Must be finite.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Number(f64);

impl<'de> Deserialize<'de> for Number {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Wire {
            Text(String),
            Number(f64),
        }
        let value = match Wire::deserialize(deserializer)? {
            Wire::Text(text) => text.parse::<f64>().map_err(serde::de::Error::custom)?,
            Wire::Number(number) => number,
        };
        if value.is_finite() {
            Ok(Self(value))
        } else {
            Err(serde::de::Error::custom("not a finite number"))
        }
    }
}

/// One row of `fundingHistory`: a settlement of one coin.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireFunding {
    coin: String,
    funding_rate: Number,
    time: i64,
}

/// Reads a `fundingHistory` reply row by row: a row that is not a settlement of `coin` is counted
/// and left out, and at most `FUNDING_PAGE` are read.
fn funding_page(coin: &str, rows: Vec<Value>) -> FundingPage {
    let mut page = FundingPage {
        invalid: rows.len().saturating_sub(FUNDING_PAGE as usize),
        ..FundingPage::default()
    };
    for row in rows.into_iter().take(FUNDING_PAGE as usize) {
        match serde_json::from_value::<WireFunding>(row) {
            Ok(wire) if wire.coin == coin && wire.time >= 0 => page.points.push(FundingPoint {
                time_ms: Timestamp::from_unix_ms(wire.time),
                rate: wire.funding_rate.0,
            }),
            _ => page.invalid += 1,
        }
    }
    page.points.sort_by_key(|point| point.time_ms);
    page
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct AssetContext {
    /// A spot context's coin (`@107`). Perpetual contexts follow the universe's order instead.
    #[serde(default)]
    coin: Option<String>,
    mark_px: Number,
    mid_px: Option<Number>,
    prev_day_px: Number,
    day_ntl_vlm: Number,
    day_base_vlm: Option<Number>,
    #[serde(default)]
    oracle_px: Option<Number>,
    #[serde(default)]
    funding: Option<Number>,
    #[serde(default)]
    open_interest: Option<Number>,
}

#[derive(Deserialize)]
struct WireCandle {
    t: i64,
    #[serde(default)]
    s: Option<String>,
    #[serde(default)]
    i: Option<String>,
    o: Number,
    h: Number,
    l: Number,
    c: Number,
    v: Number,
}

impl WireCandle {
    /// The candle, if its values are consistent.
    fn candle(&self) -> Option<Candle> {
        let candle = Candle {
            time_ms: Timestamp::from_unix_ms(self.t),
            open: self.o.0,
            high: self.h.0,
            low: self.l.0,
            close: self.c.0,
            volume: self.v.0,
        };
        let consistent = candle.low > 0.0
            && candle.low <= candle.open.min(candle.close)
            && candle.high >= candle.open.max(candle.close)
            && candle.volume >= 0.0;
        consistent.then_some(candle)
    }
}

/// What a market is beyond the 24 hour statistics every market has, from the catalog's metadata.
/// A context is read as its market's kind, so a spot market never shows funding.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Contract {
    Spot,
    /// A perpetual, and the most leverage Hyperliquid allows on it.
    Perpetual {
        max_leverage: Option<u32>,
    },
}

/// A perpetual's contract statistics from a Hyperliquid asset context.
#[derive(Debug, Clone, Copy)]
pub(super) struct PerpetualStatistics {
    oracle: f64,
    funding_rate: f64,
    /// Open interest in USD notional (`openInterest * markPx`).
    open_interest: f64,
    max_leverage: Option<u32>,
}

impl PerpetualStatistics {
    /// The statistics, when the context carries all of them and they are usable.
    fn from_context(context: &AssetContext, mark: f64, max_leverage: Option<u32>) -> Option<Self> {
        let oracle = context.oracle_px?.0;
        let funding_rate = context.funding?.0;
        let contracts = context.open_interest?.0;
        let open_interest = contracts * mark;
        (oracle > 0.0 && contracts >= 0.0 && open_interest.is_finite()).then_some(Self {
            oracle,
            funding_rate,
            open_interest,
            max_leverage: max_leverage.filter(|&leverage| leverage > 0),
        })
    }
}

/// A market's 24 hour statistics as of the last catalog read.
#[derive(Debug, Clone, Copy)]
pub(super) struct Statistics {
    mark: f64,
    mid: Option<f64>,
    previous_day: f64,
    base_volume: f64,
    /// 24 hour volume in the quote asset.
    notional_volume: f64,
    contract: Contract,
    /// A perpetual's contract statistics. None on spot, and on a perpetual whose context lacks
    /// them or carries unusable ones: the market and its price stay, only these read unknown.
    /// Refusing the whole context instead would drop the market from the snapshot, and the
    /// catalog would delist it.
    perpetual: Option<PerpetualStatistics>,
}

impl Statistics {
    pub(super) fn from_context(context: &AssetContext, contract: Contract) -> Option<Self> {
        let mark = context.mark_px.0;
        let base_volume = match context.day_base_vlm {
            Some(volume) => volume.0,
            None => context.day_ntl_vlm.0 / mark,
        };
        if !(mark > 0.0 && base_volume >= 0.0) {
            return None;
        }
        let perpetual = match contract {
            Contract::Spot => None,
            Contract::Perpetual { max_leverage } => {
                let perpetual = PerpetualStatistics::from_context(context, mark, max_leverage);
                if perpetual.is_none() {
                    tracing::warn!("hyperliquid_perpetual_context_incomplete");
                }
                perpetual
            }
        };
        Some(Self {
            mark,
            mid: context.mid_px.map(|mid| mid.0).filter(|mid| *mid > 0.0),
            previous_day: context.prev_day_px.0,
            base_volume,
            notional_volume: context.day_ntl_vlm.0,
            contract,
            perpetual,
        })
    }

    fn last(&self) -> f64 {
        self.mid.unwrap_or(self.mark)
    }
}

/// Highest and lowest trade over roughly the last day, from hourly candles.
#[derive(Debug, Clone, Copy)]
struct Range {
    high: f64,
    low: f64,
}

fn ticker(statistics: &Statistics, last: f64, range: Option<Range>, now: Timestamp) -> Ticker {
    let (high, low) = range.map_or((last, last), |range| {
        (range.high.max(last), range.low.min(last))
    });
    Ticker {
        time_ms: now,
        last,
        // A market listed within the day has no previous price; it shows no change.
        open_24h: if statistics.previous_day > 0.0 {
            statistics.previous_day
        } else {
            last
        },
        high_24h: high,
        low_24h: low,
        volume_24h: statistics.base_volume,
        perpetual: statistics.perpetual.map(|perp| PerpetualTicker {
            mark: statistics.mark,
            oracle: perp.oracle,
            funding_rate: perp.funding_rate,
            next_funding_ms: next_funding(now),
            open_interest: perp.open_interest,
            max_leverage: perp.max_leverage,
        }),
    }
}

/// A value read at `at`.
struct Cached<T> {
    at: Timestamp,
    value: Arc<T>,
}

impl<T> Cached<T> {
    fn fresh(&self, now: Timestamp, ttl: Duration) -> Option<Arc<T>> {
        (now < self.at + ttl && self.at <= now).then(|| self.value.clone())
    }
}

#[derive(Default)]
struct Cache {
    snapshot: Option<Cached<Snapshot>>,
    listing: Option<Cached<Listing>>,
    /// Catalog entries read one by one (`Inner::entries`), by id.
    entries: HashMap<InstrumentId, Cached<Entry>>,
    mids: Option<Cached<HashMap<String, f64>>>,
    ranges: HashMap<String, Cached<Range>>,
    /// By icon name.
    logos: HashMap<String, Cached<Option<LogoImage>>>,
}

struct Inner {
    transport: Arc<dyn Transport>,
    clock: Arc<dyn Clock>,
    timer: Arc<dyn Timer>,
    store: Option<Arc<dyn MarketStore>>,
    cache: Mutex<Cache>,
}

/// Hyperliquid's perpetual and spot markets.
pub struct HyperliquidMarket {
    inner: Arc<Inner>,
}

impl HyperliquidMarket {
    pub fn new(
        transport: Arc<dyn Transport>,
        clock: Arc<dyn Clock>,
        timer: Arc<dyn Timer>,
    ) -> Self {
        Self {
            inner: Arc::new(Inner {
                transport,
                clock,
                timer,
                store: None,
                cache: Mutex::new(Cache::default()),
            }),
        }
    }

    /// Reads the catalog and history from `store` too, as the ingester writes them.
    pub fn with_store(self, store: Arc<dyn MarketStore>) -> Self {
        let inner = Arc::into_inner(self.inner).expect("configured before use");
        Self {
            inner: Arc::new(Inner {
                store: Some(store),
                ..inner
            }),
        }
    }
}

impl Inner {
    fn cache(&self) -> std::sync::MutexGuard<'_, Cache> {
        self.cache.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The value in the cache's `slot` while it is younger than `ttl`; otherwise `read`'s, which
    /// is cached once it resolves.
    async fn cached<T, F>(
        &self,
        slot: fn(&mut Cache) -> &mut Option<Cached<T>>,
        ttl: Duration,
        read: impl FnOnce() -> F,
    ) -> Result<Arc<T>, ProviderError>
    where
        F: Future<Output = Result<T, ProviderError>>,
    {
        let now = self.clock.now();
        if let Some(value) = slot(&mut self.cache())
            .as_ref()
            .and_then(|cached| cached.fresh(now, ttl))
        {
            return Ok(value);
        }
        let value = Arc::new(read().await?);
        *slot(&mut self.cache()) = Some(Cached {
            at: now,
            value: value.clone(),
        });
        Ok(value)
    }

    async fn info<T: DeserializeOwned>(&self, request: Value) -> Result<T, ProviderError> {
        let reply = self.transport.info(request).await?;
        serde_json::from_str(&reply).map_err(|error| {
            tracing::error!(%error, "hyperliquid_unexpected_reply");
            ProviderError
        })
    }

    /// Every market with its 24 hour statistics, from Hyperliquid.
    async fn snapshot(&self) -> Result<Arc<Snapshot>, ProviderError> {
        self.cached(
            |cache| &mut cache.snapshot,
            CATALOG_TTL,
            || async {
                let (perpetuals, spot) = future::try_join(
                    self.info(json!({ "type": "metaAndAssetCtxs" })),
                    self.info(json!({ "type": "spotMetaAndAssetCtxs" })),
                )
                .await?;
                Snapshot::parse(perpetuals, spot)
            },
        )
        .await
    }

    /// The catalog: stored when the ingester has stored one, otherwise derived from a snapshot
    /// with the same rules. A stored one is read again only when the store says it changed.
    async fn listing(&self) -> Result<Arc<Listing>, ProviderError> {
        self.cached(
            |cache| &mut cache.listing,
            CATALOG_TTL,
            || async {
                let mut version = None;
                let mut stored = Vec::new();
                // The adapter logs a failure; the catalog then comes from Hyperliquid.
                if let Some(store) = &self.store {
                    version = store.state().await.ok().map(|state| state.catalog);
                    let kept = self
                        .cache()
                        .listing
                        .as_ref()
                        .map(|cached| cached.value.clone());
                    if let Some(kept) = kept
                        && version.is_some()
                        && kept.version == version
                    {
                        return Ok(Listing::clone(&kept));
                    }
                    // The catalog changed, or was never read here: entries read one by one may
                    // be out of date too.
                    self.cache().entries.clear();
                    stored = store.instruments().await.unwrap_or_default();
                }
                if stored.is_empty() {
                    let records =
                        catalog::reconcile(&[], &*self.snapshot().await?, self.clock.now());
                    return Ok(Listing::from_records(records, None));
                }
                Ok(Listing::from_records(stored, version))
            },
        )
        .await
    }

    /// Forgets the cached catalog, after the ingester changed it.
    fn forget_listing(&self) {
        let mut cache = self.cache();
        cache.listing = None;
        cache.entries.clear();
    }

    /// The catalog entries of `ids`, listed or delisted, by id: from the cached catalog while it
    /// is fresh, otherwise from the entries read for at most as long, and only the rest from the
    /// stored catalog's rows, which are then cached. Reading the whole stored catalog costs a
    /// reader that watches a few markets most of its CPU time, so it is read only when the store
    /// has no catalog yet, or cannot be read; markets that are simply not stored are left out.
    async fn entries(
        &self,
        ids: &[InstrumentId],
    ) -> Result<HashMap<InstrumentId, Entry>, ProviderError> {
        let now = self.clock.now();
        let (listing, mut found, missing) = {
            let cache = self.cache();
            let listing = cache
                .listing
                .as_ref()
                .and_then(|cached| cached.fresh(now, CATALOG_TTL));
            let mut found = HashMap::new();
            let mut missing = Vec::new();
            for id in ids {
                match cache
                    .entries
                    .get(id)
                    .and_then(|cached| cached.fresh(now, CATALOG_TTL))
                {
                    Some(entry) => {
                        found.insert(id.clone(), Entry::clone(&entry));
                    }
                    None => missing.push(id.clone()),
                }
            }
            (listing, found, missing)
        };
        if let Some(listing) = listing {
            return Ok(Self::found_in(&listing, ids));
        }
        if missing.is_empty() {
            return Ok(found);
        }
        if let Some(store) = &self.store
            // The adapter logs a failure; the whole catalog is read instead.
            && let Ok(records) = store.instruments_of(&missing).await
            && (!records.is_empty() || store.has_instruments().await == Ok(true))
        {
            let mut cache = self.cache();
            for record in records {
                let entry = Entry {
                    instrument: record.instrument,
                    coin: record.coin,
                    listed: record.listed,
                };
                let id = entry.instrument.id.clone();
                cache.entries.insert(
                    id.clone(),
                    Cached {
                        at: now,
                        value: Arc::new(entry.clone()),
                    },
                );
                found.insert(id, entry);
            }
            return Ok(found);
        }
        Ok(Self::found_in(&*self.listing().await?, ids))
    }

    /// The entries of `ids` in `listing`, by id.
    fn found_in(listing: &Listing, ids: &[InstrumentId]) -> HashMap<InstrumentId, Entry> {
        ids.iter()
            .filter_map(|id| Some((id.clone(), listing.find(id)?.clone())))
            .collect()
    }

    /// The catalog entry of `id`, listed or delisted: one `entries` read while it is fresh,
    /// otherwise the catalog's. Either is kept for `CATALOG_TTL` at most, and both are forgotten
    /// when this isolate sees the catalog change.
    async fn entry(&self, id: &InstrumentId) -> Result<Option<Entry>, ProviderError> {
        let now = self.clock.now();
        if let Some(entry) = self
            .cache()
            .entries
            .get(id)
            .and_then(|cached| cached.fresh(now, CATALOG_TTL))
        {
            return Ok(Some(Entry::clone(&entry)));
        }
        Ok(self.listing().await?.find(id).cloned())
    }

    /// Each perpetual's statistics by coin, from `metaAndAssetCtxs` alone (20 weight), not
    /// cached: the alert job reads it once a run.
    async fn perpetual_statistics(&self) -> Result<HashMap<String, Statistics>, ProviderError> {
        catalog::perpetual_statistics(self.info(json!({ "type": "metaAndAssetCtxs" })).await?)
    }

    /// Each spot market's statistics by coin, from `spotMetaAndAssetCtxs` (20 weight), whose
    /// metadata, most of the reply, is skipped rather than read.
    async fn spot_statistics(&self) -> Result<HashMap<String, Statistics>, ProviderError> {
        let (_, contexts): (IgnoredAny, Vec<AssetContext>) =
            self.info(json!({ "type": "spotMetaAndAssetCtxs" })).await?;
        catalog::spot_statistics(&contexts)
    }

    /// Every market's mid price, by coin.
    async fn mids(&self) -> Result<Arc<HashMap<String, f64>>, ProviderError> {
        self.cached(
            |cache| &mut cache.mids,
            MIDS_TTL,
            || async {
                let mids: HashMap<String, Number> = self.info(json!({ "type": "allMids" })).await?;
                Ok(mids
                    .into_iter()
                    .filter(|(_, mid)| mid.0 > 0.0)
                    .map(|(coin, mid)| (coin, mid.0))
                    .collect())
            },
        )
        .await
    }

    /// Candles of `coin` that open in `[start, end]`, oldest first.
    async fn candles(
        &self,
        coin: &str,
        interval: Interval,
        start: i64,
        end: i64,
    ) -> Result<Vec<Candle>, ProviderError> {
        let rows: Vec<WireCandle> = self
            .info(json!({
                "type": "candleSnapshot",
                "req": {
                    "coin": coin,
                    "interval": interval.label(),
                    "startTime": start,
                    "endTime": end,
                },
            }))
            .await?;
        let mut candles = rows
            .iter()
            .filter(|row| (start..=end).contains(&row.t))
            .map(|row| {
                row.candle().ok_or_else(|| {
                    tracing::error!("hyperliquid_inconsistent_candle");
                    ProviderError
                })
            })
            .collect::<Result<Vec<_>, _>>()?;
        candles.sort_by_key(|candle| candle.time_ms);
        candles.dedup_by_key(|candle| candle.time_ms);
        Ok(candles)
    }

    /// The range of the hourly candles that overlap the last 24 hours.
    async fn range(&self, coin: &str) -> Result<Option<Range>, ProviderError> {
        let now = self.clock.now();
        if let Some(range) = self
            .cache()
            .ranges
            .get(coin)
            .and_then(|cached| cached.fresh(now, RANGE_TTL))
        {
            return Ok(Some(*range));
        }
        let end = now.unix_ms();
        let start = Interval::OneHour.open_of(end - Interval::OneDay.millis());
        let candles = self.candles(coin, Interval::OneHour, start, end).await?;
        let Some(range) = candles.iter().fold(None, |range: Option<Range>, candle| {
            Some(range.map_or(
                Range {
                    high: candle.high,
                    low: candle.low,
                },
                |range| Range {
                    high: range.high.max(candle.high),
                    low: range.low.min(candle.low),
                },
            ))
        }) else {
            return Ok(None);
        };
        self.cache().ranges.insert(
            coin.to_owned(),
            Cached {
                at: now,
                value: Arc::new(range),
            },
        );
        Ok(Some(range))
    }

    /// The ticker of a listed market, or None when Hyperliquid no longer reports it.
    async fn ticker_of(
        &self,
        coin: &str,
        snapshot: &Snapshot,
        mids: &HashMap<String, f64>,
    ) -> Result<Option<Ticker>, ProviderError> {
        let Some(statistics) = snapshot.statistics(coin) else {
            return Ok(None);
        };
        let last = mids.get(coin).copied().unwrap_or_else(|| statistics.last());
        let range = self.range(coin).await?;
        Ok(Some(ticker(statistics, last, range, self.clock.now())))
    }

    /// Up to `limit` candles of `entry` opening in `[start, end]`: Hyperliquid's for the part it
    /// still keeps, stored ones for the rest. When Hyperliquid fails, stored candles stand in,
    /// and only a read with none is an error. A delisted market reads storage alone: its
    /// latest `limit` candles opening by `end`.
    async fn history(
        &self,
        entry: &Entry,
        interval: Interval,
        start: i64,
        end: i64,
        limit: u32,
    ) -> Result<Vec<Candle>, ProviderError> {
        let from = start.max(live_horizon(interval, self.clock.now().unix_ms()));
        let live =
            (entry.listed && end >= from).then(|| self.candles(&entry.coin, interval, from, end));
        let live = match live {
            Some(read) => Some(read.await),
            None => None,
        };
        let stored_end = match &live {
            Some(Ok(_)) => from - 1,
            _ => end,
        };
        // A delisted market's candles stop when it left, so its window is its latest `limit`
        // stored candles rather than the latest `limit` intervals.
        let stored_start = if entry.listed { start } else { i64::MIN };
        let mut stored = Vec::new();
        if let Some(store) = &self.store
            && stored_end >= stored_start
        {
            match store
                .candles(
                    &entry.instrument.id,
                    interval,
                    Timestamp::from_unix_ms(stored_start),
                    Timestamp::from_unix_ms(stored_end),
                    limit,
                )
                .await
            {
                Ok(candles) => stored = candles,
                // The adapter logs why; without stored candles only a failed live read fails.
                Err(_) if matches!(live, Some(Ok(_))) => {}
                Err(_) => return Err(ProviderError),
            }
        }
        let mut candles = match live {
            Some(Ok(live)) => {
                stored.extend(live);
                stored
            }
            Some(Err(error)) if stored.is_empty() => return Err(error),
            Some(Err(_)) => {
                tracing::warn!("hyperliquid_history_from_store");
                stored
            }
            None => stored,
        };
        let excess = candles.len().saturating_sub(limit as usize);
        candles.drain(..excess);
        Ok(candles)
    }

    async fn live(
        self: Arc<Self>,
        id: InstrumentId,
        interval: Interval,
    ) -> BoxStream<'static, Result<MarketUpdate, ProviderError>> {
        let start = async {
            let listing = self.listing().await?;
            let coin = listing.listed(&id).ok_or(ProviderError)?.coin.clone();
            let (snapshot, mids) = future::try_join(self.snapshot(), self.mids()).await?;
            let contract = snapshot.statistics(&coin).ok_or(ProviderError)?.contract;
            let ticker = self
                .ticker_of(&coin, &snapshot, &mids)
                .await?
                .ok_or(ProviderError)?;
            let end = self.clock.now().unix_ms();
            let candle = self
                .candles(&coin, interval, interval.open_of(end), end)
                .await?
                .pop();
            Ok::<_, ProviderError>((coin, ticker, contract, candle))
        };
        let (coin, ticker, contract, candle) = match start.await {
            Ok(start) => start,
            Err(error) => return stream::once(async move { Err(error) }).boxed(),
        };
        let messages = self.transport.subscribe(vec![
            json!({ "type": "candle", "coin": coin, "interval": interval.label() }),
            json!({ "type": "activeAssetCtx", "coin": coin }),
        ]);
        let now = self.clock.now();
        let live = Live {
            messages,
            coin,
            interval,
            candle,
            closed: None,
            ticker,
            contract,
            heard: now,
            next: now,
            ended: false,
        };
        let clock = self.clock.clone();
        let timer = self.timer.clone();
        stream::unfold(live, move |live| {
            Live::next(live, clock.clone(), timer.clone())
        })
        .boxed()
    }
}

/// A WebSocket message: its channel and data.
#[derive(Deserialize)]
struct Message {
    channel: String,
    #[serde(default)]
    data: Value,
}

#[derive(Deserialize)]
struct ContextMessage {
    coin: String,
    ctx: AssetContext,
}

/// The state of one live stream.
struct Live {
    messages: BoxStream<'static, Result<String, ProviderError>>,
    coin: String,
    interval: Interval,
    /// The forming candle; none until the market's first trade in this interval.
    candle: Option<Candle>,
    /// The candle that closed since the last update.
    closed: Option<Candle>,
    ticker: Ticker,
    /// What the market is, so its contexts are read as that kind.
    contract: Contract,
    /// When Hyperliquid last sent anything.
    heard: Timestamp,
    /// When the next update is due.
    next: Timestamp,
    ended: bool,
}

impl Live {
    async fn next(
        mut self,
        clock: Arc<dyn Clock>,
        timer: Arc<dyn Timer>,
    ) -> Option<(Result<MarketUpdate, ProviderError>, Self)> {
        if self.ended {
            return None;
        }
        loop {
            let now = clock.now();
            if self.heard + STREAM_SILENCE <= now {
                tracing::error!("hyperliquid_stream_silent");
                return self.fail();
            }
            if now >= self.next
                && let Some(candle) = self.candle
            {
                self.next = now + STREAM_TICK;
                let update = MarketUpdate {
                    closed: self.closed.take(),
                    candle,
                    ticker: Ticker {
                        time_ms: now,
                        perpetual: self.ticker.perpetual.map(|perp| PerpetualTicker {
                            next_funding_ms: next_funding(now),
                            ..perp
                        }),
                        ..self.ticker
                    },
                };
                return Some((Ok(update), self));
            }
            let due = if self.candle.is_some() {
                self.next
            } else {
                self.heard + STREAM_SILENCE
            };
            let wait = now.until(due).max(Duration::from_millis(1));
            let message = match future::select(self.messages.next(), timer.sleep(wait)).await {
                Either::Left((message, _)) => message,
                Either::Right(_) => continue,
            };
            match message {
                Some(Ok(text)) => {
                    self.heard = clock.now();
                    if self.apply(&text).is_err() {
                        return self.fail();
                    }
                }
                // The transport logs why.
                Some(Err(ProviderError)) | None => return self.fail(),
            }
        }
    }

    fn fail(mut self) -> Option<(Result<MarketUpdate, ProviderError>, Self)> {
        self.ended = true;
        Some((Err(ProviderError), self))
    }

    /// Applies one WebSocket message. Messages for other channels or markets are ignored; an
    /// error message or malformed data for this market is an error.
    fn apply(&mut self, text: &str) -> Result<(), ProviderError> {
        let unexpected = |error: serde_json::Error| {
            tracing::error!(%error, "hyperliquid_unexpected_message");
            ProviderError
        };
        let message: Message = serde_json::from_str(text).map_err(unexpected)?;
        match message.channel.as_str() {
            "candle" => {
                let candles: Vec<WireCandle> = match message.data {
                    Value::Array(_) => serde_json::from_value(message.data),
                    data => serde_json::from_value(data).map(|candle| vec![candle]),
                }
                .map_err(unexpected)?;
                let (coin, label) = (self.coin.clone(), self.interval.label());
                for wire in candles.iter().filter(|wire| {
                    wire.s.as_deref() == Some(coin.as_str()) && wire.i.as_deref() == Some(label)
                }) {
                    let Some(candle) = wire.candle() else {
                        tracing::error!("hyperliquid_inconsistent_candle");
                        return Err(ProviderError);
                    };
                    self.candle(candle);
                }
                Ok(())
            }
            "activeAssetCtx" | "activeSpotAssetCtx" => {
                let context: ContextMessage =
                    serde_json::from_value(message.data).map_err(unexpected)?;
                if context.coin == self.coin
                    && let Some(statistics) = Statistics::from_context(&context.ctx, self.contract)
                {
                    let last = statistics.last();
                    let range = Range {
                        high: self.ticker.high_24h,
                        low: self.ticker.low_24h,
                    };
                    self.ticker = ticker(&statistics, last, Some(range), self.ticker.time_ms);
                }
                Ok(())
            }
            "error" => {
                tracing::error!("hyperliquid_stream_refused");
                Err(ProviderError)
            }
            // Subscription acknowledgements, pongs.
            _ => Ok(()),
        }
    }

    /// Takes a candle update: the forming candle again, or the next one opening.
    fn candle(&mut self, candle: Candle) {
        match self.candle {
            Some(current) if candle.time_ms < current.time_ms => {}
            Some(current) if candle.time_ms > current.time_ms => {
                self.closed = Some(current);
                self.candle = Some(candle);
            }
            _ => self.candle = Some(candle),
        }
        self.ticker.high_24h = self.ticker.high_24h.max(candle.high);
        self.ticker.low_24h = self.ticker.low_24h.min(candle.low);
    }
}

#[async_trait]
impl MarketData for HyperliquidMarket {
    fn source(&self) -> DataSource {
        DataSource::Hyperliquid
    }

    async fn instruments(&self) -> Result<Vec<Instrument>, ProviderError> {
        Ok(self.inner.listing().await?.instruments(true))
    }

    async fn delisted(&self) -> Result<Vec<Instrument>, ProviderError> {
        Ok(self.inner.listing().await?.instruments(false))
    }

    async fn instrument(&self, id: &InstrumentId) -> Result<Option<Instrument>, ProviderError> {
        Ok(self
            .inner
            .listing()
            .await?
            .listed(id)
            .map(|entry| entry.instrument.clone()))
    }

    async fn candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        before: Option<Timestamp>,
        limit: u32,
    ) -> Result<Option<Vec<Candle>>, ProviderError> {
        let Some(entry) = self.inner.entry(id).await? else {
            return Ok(None);
        };
        let now = self.inner.clock.now().unix_ms();
        // A candle is included when it opens strictly before `before`.
        let end = before.map_or(now, |before| (before.unix_ms() - 1).min(now));
        let start = interval.open_of(end) - (i64::from(limit) - 1) * interval.millis();
        Ok(Some(
            self.inner
                .history(&entry, interval, start, end, limit)
                .await?,
        ))
    }

    /// One `fundingHistory` request: weight 20, plus one per 20 rows returned.
    async fn funding_history(
        &self,
        id: &InstrumentId,
        start: Timestamp,
        end: Timestamp,
    ) -> Result<Option<FundingPage>, ProviderError> {
        let listing = self.inner.listing().await?;
        let Some(entry) = listing
            .listed(id)
            .filter(|entry| entry.instrument.kind == InstrumentKind::Perpetual)
        else {
            return Ok(None);
        };
        let rows: Vec<Value> = self
            .inner
            .info(json!({
                "type": "fundingHistory",
                "coin": entry.coin,
                "startTime": start.unix_ms(),
                "endTime": end.unix_ms(),
            }))
            .await?;
        Ok(Some(funding_page(&entry.coin, rows)))
    }

    async fn ticker(&self, id: &InstrumentId) -> Result<Option<Ticker>, ProviderError> {
        let listing = self.inner.listing().await?;
        let Some(entry) = listing.listed(id) else {
            return Ok(None);
        };
        let (snapshot, mids) = future::try_join(self.inner.snapshot(), self.inner.mids()).await?;
        self.inner.ticker_of(&entry.coin, &snapshot, &mids).await
    }

    /// Reads the stored catalog's rows of these markets and every mid price (2 weight), and the
    /// statistics only of the kinds that need them (20 weight each): perpetuals or spot markets
    /// asked for a ticker, or for a price with no mid. No candles: a day range not read already
    /// is the last price. Without mid prices nothing is read.
    async fn quotes(&self, prices: &[InstrumentId], tickers: &[InstrumentId]) -> Quotes {
        let ids: Vec<InstrumentId> = prices
            .iter()
            .chain(tickers)
            .cloned()
            .collect::<std::collections::HashSet<_>>()
            .into_iter()
            .collect();
        if ids.is_empty() {
            return Quotes::default();
        }
        // The catalog first, and not beside the prices: see `last_prices`.
        let Ok(entries) = self.inner.entries(&ids).await else {
            return Quotes::default();
        };
        let Ok(mids) = self.inner.mids().await else {
            return Quotes::default();
        };
        let listed = |id: &InstrumentId| entries.get(id).filter(|entry| entry.listed);
        let without_mid = prices
            .iter()
            .filter_map(listed)
            .filter(|entry| !mids.contains_key(&entry.coin));
        let mut kinds = tickers
            .iter()
            .filter_map(listed)
            .chain(without_mid)
            .map(|entry| entry.instrument.kind);
        let (perpetual, spot) = (
            kinds.clone().any(|kind| kind == InstrumentKind::Perpetual),
            kinds.any(|kind| kind == InstrumentKind::Spot),
        );
        // The adapter logs its own failures; those markets' values are left out.
        let (perpetual, spot) = future::join(
            async {
                if perpetual {
                    self.inner.perpetual_statistics().await.ok()
                } else {
                    None
                }
            },
            async {
                if spot {
                    self.inner.spot_statistics().await.ok()
                } else {
                    None
                }
            },
        )
        .await;
        let statistics = |entry: &Entry| match entry.instrument.kind {
            InstrumentKind::Perpetual => perpetual.as_ref()?.get(&entry.coin),
            InstrumentKind::Spot => spot.as_ref()?.get(&entry.coin),
        };
        let now = self.inner.clock.now();
        Quotes {
            prices: prices
                .iter()
                .filter_map(|id| {
                    let entry = listed(id)?;
                    let last = match mids.get(&entry.coin) {
                        Some(mid) => *mid,
                        None => statistics(entry)?.last(),
                    };
                    Some((id.clone(), last))
                })
                .collect(),
            tickers: tickers
                .iter()
                .filter_map(|id| {
                    let entry = listed(id)?;
                    let statistics = statistics(entry)?;
                    let last = mids
                        .get(&entry.coin)
                        .copied()
                        .unwrap_or_else(|| statistics.last());
                    let range = self
                        .inner
                        .cache()
                        .ranges
                        .get(&entry.coin)
                        .and_then(|cached| cached.fresh(now, RANGE_TTL))
                        .map(|range| *range);
                    Some((id.clone(), ticker(statistics, last, range, now)))
                })
                .collect(),
        }
    }

    /// The cached catalog and mid prices alone: no day range, so no candle request.
    async fn last_prices(&self, ids: &[InstrumentId]) -> HashMap<InstrumentId, LastPrice> {
        // First, and not beside the prices: a failing provider would drop it before it is cached,
        // and every read of an outage would query the stored catalog again.
        let Ok(listing) = self.inner.listing().await else {
            return HashMap::new();
        };
        let Ok((snapshot, mids)) = future::try_join(self.inner.snapshot(), self.inner.mids()).await
        else {
            return HashMap::new();
        };
        let now = self.inner.clock.now();
        ids.iter()
            .filter_map(|id| {
                let coin = &listing.listed(id)?.coin;
                let statistics = snapshot.statistics(coin)?;
                let last = mids.get(coin).copied().unwrap_or_else(|| statistics.last());
                let ticker = ticker(statistics, last, None, now);
                Some((id.clone(), ticker.into()))
            })
            .collect()
    }

    async fn logo(&self, id: &InstrumentId) -> Result<Option<LogoImage>, ProviderError> {
        let listing = self.inner.listing().await?;
        let Some(name) = listing.find(id).and_then(icons::name) else {
            return Ok(None);
        };
        let now = self.inner.clock.now();
        if let Some(logo) = self
            .inner
            .cache()
            .logos
            .get(name)
            .and_then(|cached| cached.fresh(now, LOGO_TTL))
        {
            return Ok(logo.as_ref().clone());
        }
        let svg = self.inner.transport.icon(name).await?;
        let logo = svg.as_deref().and_then(LogoImage::parse);
        if svg.is_some() && logo.is_none() {
            tracing::warn!(icon = name, "hyperliquid_icon_refused");
        }
        let mut cache = self.inner.cache();
        let kept: usize = cache
            .logos
            .values()
            .filter_map(|cached| cached.value.as_ref().as_ref())
            .map(|logo| logo.as_str().len())
            .sum();
        if kept >= MAX_LOGO_CACHE {
            cache.logos.clear();
        }
        cache.logos.insert(
            name.to_owned(),
            Cached {
                at: now,
                value: Arc::new(logo.clone()),
            },
        );
        Ok(logo)
    }

    fn updates(
        &self,
        id: &InstrumentId,
        interval: Interval,
    ) -> BoxStream<'static, Result<MarketUpdate, ProviderError>> {
        self.inner
            .clone()
            .live(id.clone(), interval)
            .flatten_stream()
            .boxed()
    }
}

mod catalog;
mod icons;
pub(crate) mod sync;

#[cfg(test)]
mod tests;
