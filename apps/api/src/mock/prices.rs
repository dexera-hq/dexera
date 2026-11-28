//! Market prices for the simulations that quote them: the chat simulation and the portfolio
//! demo. Positions and people are simulated; their prices come from the configured `MarketData`
//! (Hyperliquid, or the market mock offline and in tests).
//!
//! One reader per isolate keeps what it read, so neither a request nor a simulated message costs
//! a provider read of its own:
//! - live quotes (last price and 24 hour open) of the demo's perpetuals, read at most every
//!   `LIVE_TTL` through `MarketData::last_prices`, which shares the adapter's own caches;
//! - their 1 hour candles over a requested window, read once and then only the candles that
//!   opened since. Closed candles never change, so the cache only grows at its end and is cut at
//!   its start.
//!
//! When a read fails, the last good values stay in use and are reported with their time, so
//! callers can say the prices are stale. Nothing here writes storage.

use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use futures_util::future::join_all;

use crate::{
    clock::Timestamp,
    market::{DataSource, InstrumentId, InstrumentKind, Interval, LastPrice, MarketData},
};

/// The assets both simulations trade and talk about, as perpetuals.
pub const ASSETS: [&str; 10] = [
    "BTC", "ETH", "SOL", "HYPE", "XRP", "DOGE", "LINK", "AVAX", "SUI", "ARB",
];
/// Live quotes are read again after this long.
pub const LIVE_TTL: Duration = Duration::from_secs(5);
/// A live quote older than this is stale.
pub const FRESH: Duration = Duration::from_secs(60);
/// A failed candle read is not tried again for this long.
const RETRY: Duration = Duration::from_secs(30);
const HOUR_MS: i64 = Interval::OneHour.millis();
/// Hours read at most at once, about 70 days; longer windows are refused.
pub const MAX_HOURS: u32 = 1_700;

/// The perpetual of an asset.
pub fn perpetual(asset: &str) -> Option<InstrumentId> {
    InstrumentId::of(asset, "USDC", InstrumentKind::Perpetual)
}

/// An hour's open and close.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Hour {
    open: f64,
    close: f64,
}

/// One asset's 1 hour candles, by open time.
#[derive(Debug, Clone, Default)]
pub struct Hourly {
    hours: BTreeMap<i64, Hour>,
    /// The first hour the cache answers for: read from there, so an hour before the market's
    /// first candle is known to have none.
    start: Option<i64>,
    /// When the candles were last read.
    read_at: Option<Timestamp>,
    /// When a read last failed.
    failed_at: Option<Timestamp>,
}

impl Hourly {
    fn last(&self) -> Option<i64> {
        self.hours.keys().next_back().copied()
    }

    /// The price at `at_ms`: the open of the hour it falls in. In a gap, or past the last hour
    /// read, the latest close before it. None before the first hour read.
    pub fn at(&self, at_ms: i64) -> Option<f64> {
        let hour = Interval::OneHour.open_of(at_ms);
        let (open_ms, candle) = self.hours.range(..=hour).next_back()?;
        Some(if *open_ms == hour {
            candle.open
        } else {
            candle.close
        })
    }

    /// The last close read and when it was read.
    pub fn latest(&self) -> Option<(f64, Timestamp)> {
        let (_, candle) = self.hours.iter().next_back()?;
        Some((candle.close, self.read_at?))
    }

    /// Whether the hours from `from` to `to` are all read.
    fn covers(&self, from: i64, to: i64) -> bool {
        self.start.is_some_and(|start| start <= from) && self.last().is_some_and(|last| last >= to)
    }
}

/// What the reader has of the 1 hour candles over a window.
#[derive(Debug, Clone)]
pub struct HourlyPrices {
    /// Every asset that has candles over the window, missing ones left out.
    pub assets: HashMap<&'static str, Arc<Hourly>>,
    /// True when an asset's candles stop before the window's end.
    pub stale: bool,
}

/// A live quote and when it was read.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Quote {
    pub price: LastPrice,
    pub read_at: Timestamp,
}

#[derive(Default)]
struct State {
    live: HashMap<&'static str, Quote>,
    live_tried_at: Option<Timestamp>,
    hourly: HashMap<&'static str, Arc<Hourly>>,
}

/// The simulations' price reader, shared by every request in an isolate.
pub struct DemoPrices {
    market: Option<Arc<dyn MarketData>>,
    state: Mutex<State>,
}

/// A market value is used only when it is a positive, finite price.
fn valid(price: f64) -> bool {
    price.is_finite() && price > 0.0
}

impl DemoPrices {
    /// Prices from `market`; with none, every read finds nothing.
    pub fn new(market: Option<Arc<dyn MarketData>>) -> Self {
        Self {
            market,
            state: Mutex::new(State::default()),
        }
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Where the prices come from, or None without market data.
    pub fn source(&self) -> Option<DataSource> {
        self.market.as_ref().map(|market| market.source())
    }

    /// The latest quote of each asset that was ever read, reading again when the last attempt
    /// is older than `LIVE_TTL`. A failed read keeps the previous quotes.
    pub async fn live(&self, now: Timestamp) -> HashMap<&'static str, Quote> {
        let Some(market) = &self.market else {
            return HashMap::new();
        };
        let due = {
            let mut state = self.state();
            let due = state
                .live_tried_at
                .is_none_or(|tried| now < tried || now >= tried + LIVE_TTL);
            if due {
                state.live_tried_at = Some(now);
            }
            due
        };
        if due {
            let ids: Vec<InstrumentId> =
                ASSETS.iter().filter_map(|asset| perpetual(asset)).collect();
            let read = market.last_prices(&ids).await;
            let mut state = self.state();
            for asset in ASSETS {
                let Some(price) = perpetual(asset).and_then(|id| read.get(&id).copied()) else {
                    continue;
                };
                if valid(price.last) && valid(price.open_24h) {
                    state.live.insert(
                        asset,
                        Quote {
                            price,
                            read_at: now,
                        },
                    );
                } else {
                    tracing::warn!("demo_price_invalid");
                }
            }
            if read.len() < ASSETS.len() {
                tracing::warn!(read = read.len(), "demo_prices_incomplete");
            }
        }
        self.state().live.clone()
    }

    /// The 1 hour candles of every asset from the hour of `from` to the hour of `to`, reading
    /// only what is not cached yet. An asset whose read fails keeps what it had and is retried
    /// after `RETRY`. Candles before `from` are dropped from the cache.
    pub async fn hourly(&self, from: Timestamp, to: Timestamp, now: Timestamp) -> HourlyPrices {
        let from = Interval::OneHour.open_of(from.unix_ms());
        let to = Interval::OneHour.open_of(to.unix_ms().min(now.unix_ms()));
        let Some(market) = &self.market else {
            return HourlyPrices {
                assets: HashMap::new(),
                stale: true,
            };
        };
        let wanted: Vec<(&'static str, Option<Arc<Hourly>>)> = {
            let state = self.state();
            ASSETS
                .iter()
                .map(|asset| (*asset, state.hourly.get(asset).cloned()))
                .collect()
        };
        let reads = wanted.iter().filter_map(|(asset, cached)| {
            let covered = cached
                .as_ref()
                .is_some_and(|hourly| hourly.covers(from, to));
            let resting = cached
                .as_ref()
                .and_then(|hourly| hourly.failed_at)
                .is_some_and(|failed| now >= failed && now < failed + RETRY);
            if covered || resting {
                return None;
            }
            // Read from the last cached hour (it may have been forming), or the whole window.
            let start = cached
                .as_ref()
                .filter(|hourly| hourly.start.is_some_and(|start| start <= from))
                .and_then(|hourly| hourly.last())
                .unwrap_or(from);
            let limit = u32::try_from((to - start) / HOUR_MS + 1).ok()?;
            if limit > MAX_HOURS {
                tracing::error!("demo_prices_window_too_long");
                return None;
            }
            let id = perpetual(asset)?;
            Some(async move {
                let before = Timestamp::from_unix_ms(to + HOUR_MS);
                let read = market
                    .candles(&id, Interval::OneHour, Some(before), limit)
                    .await;
                (*asset, start, read)
            })
        });
        let results = join_all(reads).await;
        let mut state = self.state();
        for (asset, start, read) in results {
            let entry = state.hourly.entry(asset).or_default();
            let hourly = Arc::make_mut(entry);
            match read {
                Ok(Some(candles)) => {
                    if hourly.start.is_none_or(|known| known > from) {
                        hourly.hours.clear();
                        hourly.start = Some(start);
                    }
                    for candle in candles {
                        let time = candle.time_ms.unix_ms();
                        if time < start || !valid(candle.open) || !valid(candle.close) {
                            continue;
                        }
                        hourly.hours.insert(
                            time,
                            Hour {
                                open: candle.open,
                                close: candle.close,
                            },
                        );
                    }
                    hourly.read_at = Some(now);
                    hourly.failed_at = None;
                }
                Ok(None) | Err(_) => {
                    tracing::warn!("demo_prices_unavailable");
                    hourly.failed_at = Some(now);
                }
            }
            // Keep one day before the window for a read that starts a little earlier.
            let keep = from - Interval::OneDay.millis();
            if hourly.start.is_some_and(|start| start < keep) {
                hourly.hours = hourly.hours.split_off(&keep);
                hourly.start = Some(keep);
            }
        }
        let mut stale = false;
        let assets = ASSETS
            .iter()
            .filter_map(|asset| {
                let hourly = state.hourly.get(asset)?;
                if !hourly.start.is_some_and(|start| start <= from) || hourly.hours.is_empty() {
                    stale = true;
                    return None;
                }
                if !hourly.last().is_some_and(|last| last >= to) {
                    stale = true;
                }
                Some((*asset, hourly.clone()))
            })
            .collect::<HashMap<_, _>>();
        HourlyPrices {
            stale: stale || assets.len() < ASSETS.len(),
            assets,
        }
    }
}

#[cfg(test)]
pub(crate) mod fixture;
#[cfg(test)]
mod tests;
