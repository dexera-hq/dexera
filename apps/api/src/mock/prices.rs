//! Market prices for the chat simulation, which quotes them. Its people are simulated; their prices
//! come from the configured `MarketData` (Hyperliquid, or the market mock offline and in tests).
//!
//! One reader per isolate keeps the live quotes (last price and 24 hour open) it read, at most every
//! `LIVE_TTL` through `MarketData::last_prices`, which shares the adapter's own caches, so a
//! simulated message costs no provider read of its own. When a read fails, the last good values
//! stay in use and are reported with their time. Nothing here writes storage.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use crate::{
    clock::Timestamp,
    market::{InstrumentId, InstrumentKind, LastPrice, MarketData},
};

/// The assets the simulation talks about, as perpetuals.
pub const ASSETS: [&str; 10] = [
    "BTC", "ETH", "SOL", "HYPE", "XRP", "DOGE", "LINK", "AVAX", "SUI", "ARB",
];
/// Live quotes are read again after this long.
pub const LIVE_TTL: Duration = Duration::from_secs(5);
/// A live quote older than this is stale.
pub const FRESH: Duration = Duration::from_secs(60);
/// The perpetual of an asset.
pub fn perpetual(asset: &str) -> Option<InstrumentId> {
    InstrumentId::of(asset, "USDC", InstrumentKind::Perpetual)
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
}

/// The simulation's price reader, shared by every request in an isolate.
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
}

#[cfg(test)]
pub(crate) mod fixture;
#[cfg(test)]
mod tests;
