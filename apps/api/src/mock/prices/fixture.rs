//! A market for tests of the simulations' prices: fixed, easily computed prices, a settable
//! clock, counted reads and failure on demand. Never calls a provider.

use std::{
    collections::HashMap,
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
};

use async_trait::async_trait;
use futures_util::{StreamExt, stream, stream::BoxStream};

use super::{ASSETS, perpetual};
use crate::{
    clock::{Clock, Timestamp},
    market::{
        Candle, DataSource, FundingPage, Instrument, InstrumentId, InstrumentKind, Interval,
        LastPrice, MarketData, MarketUpdate, ProviderError, Ticker,
    },
};

const HOUR_MS: i64 = Interval::OneHour.millis();

#[derive(Default)]
pub struct FixtureMarket {
    now: Mutex<i64>,
    failing: AtomicBool,
    pub quote_reads: AtomicUsize,
}

impl FixtureMarket {
    pub fn at(now_ms: i64) -> Self {
        let market = Self::default();
        market.set_now(now_ms);
        market
    }

    pub fn set_now(&self, now_ms: i64) {
        *self.now.lock().unwrap() = now_ms;
    }

    pub fn fail(&self, failing: bool) {
        self.failing.store(failing, Ordering::SeqCst);
    }

    fn failing(&self) -> bool {
        self.failing.load(Ordering::SeqCst)
    }

    fn base(asset: &str) -> f64 {
        let index = ASSETS.iter().position(|known| *known == asset).unwrap_or(0);
        [
            90_000.0, 3_000.0, 140.0, 35.0, 2.2, 0.16, 13.0, 14.0, 1.6, 0.21,
        ][index]
    }

    /// The fixture's price of `asset` at the start of the hour `hour_ms`: a daily cycle of up to
    /// 2.3% plus a slow drift.
    pub fn hour_price(asset: &str, hour_ms: i64) -> f64 {
        let hour = hour_ms.div_euclid(HOUR_MS);
        let cycle = (hour.rem_euclid(24) as f64) / 1_000.0;
        let drift = (hour.rem_euclid(97) as f64) / 10_000.0;
        Self::base(asset) * (1.0 + cycle + drift)
    }

    /// The live price: 0.05% above the hour's open.
    pub fn live_price(asset: &str, now_ms: i64) -> f64 {
        Self::hour_price(asset, Interval::OneHour.open_of(now_ms)) * 1.0005
    }

    fn asset(id: &InstrumentId) -> Option<&'static str> {
        ASSETS
            .iter()
            .copied()
            .find(|asset| perpetual(asset).as_ref() == Some(id))
    }
}

impl Clock for FixtureMarket {
    fn now(&self) -> Timestamp {
        Timestamp::from_unix_ms(*self.now.lock().unwrap())
    }
}

#[async_trait]
impl MarketData for FixtureMarket {
    fn source(&self) -> DataSource {
        DataSource::Hyperliquid
    }

    async fn instruments(&self) -> Result<Vec<Instrument>, ProviderError> {
        Ok(ASSETS
            .iter()
            .filter_map(|asset| {
                Some(Instrument {
                    id: perpetual(asset)?,
                    base: (*asset).to_owned(),
                    name: (*asset).to_owned(),
                    quote: "USDC".to_owned(),
                    kind: InstrumentKind::Perpetual,
                    price_decimals: 4,
                    venue: "Fixture".to_owned(),
                })
            })
            .collect())
    }

    async fn candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        before: Option<Timestamp>,
        limit: u32,
    ) -> Result<Option<Vec<Candle>>, ProviderError> {
        if self.failing() {
            return Err(ProviderError);
        }
        let Some(asset) = Self::asset(id) else {
            return Ok(None);
        };
        assert_eq!(
            interval,
            Interval::OneHour,
            "the simulations read hourly candles"
        );
        let now = self.now().unix_ms();
        let end = before.map_or(now, |before| (before.unix_ms() - 1).min(now));
        let last = interval.open_of(end);
        let candles: Vec<Candle> = (0..i64::from(limit))
            .rev()
            .map(|back| last - back * HOUR_MS)
            .map(|open_ms| {
                let open = Self::hour_price(asset, open_ms);
                let close = if open_ms == interval.open_of(now) {
                    Self::live_price(asset, now)
                } else {
                    Self::hour_price(asset, open_ms + HOUR_MS)
                };
                Candle {
                    time_ms: Timestamp::from_unix_ms(open_ms),
                    open,
                    high: open.max(close),
                    low: open.min(close),
                    close,
                    volume: 1.0,
                }
            })
            .collect();
        Ok(Some(candles))
    }

    /// The simulations read no funding.
    async fn funding_history(
        &self,
        _id: &InstrumentId,
        _start: Timestamp,
        _end: Timestamp,
    ) -> Result<Option<FundingPage>, ProviderError> {
        Ok(None)
    }

    async fn ticker(&self, id: &InstrumentId) -> Result<Option<Ticker>, ProviderError> {
        if self.failing() {
            return Err(ProviderError);
        }
        let Some(asset) = Self::asset(id) else {
            return Ok(None);
        };
        let now = self.now().unix_ms();
        let last = Self::live_price(asset, now);
        Ok(Some(Ticker {
            time_ms: Timestamp::from_unix_ms(now),
            last,
            open_24h: Self::hour_price(asset, Interval::OneHour.open_of(now) - 24 * HOUR_MS),
            high_24h: last,
            low_24h: last,
            volume_24h: 1.0,
            perpetual: None,
        }))
    }

    async fn last_prices(&self, ids: &[InstrumentId]) -> HashMap<InstrumentId, LastPrice> {
        self.quote_reads.fetch_add(1, Ordering::SeqCst);
        let mut prices = HashMap::new();
        for id in ids {
            if let Ok(Some(ticker)) = self.ticker(id).await {
                prices.insert(id.clone(), ticker.into());
            }
        }
        prices
    }

    fn updates(
        &self,
        _: &InstrumentId,
        _: Interval,
    ) -> BoxStream<'static, Result<MarketUpdate, ProviderError>> {
        stream::empty().boxed()
    }
}
