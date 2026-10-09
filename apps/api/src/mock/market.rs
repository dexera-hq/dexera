//! Simulated market data.
//!
//! Log price is fractal value noise: ten octaves from 20 seconds to about 60 days, each with an
//! amplitude proportional to the square root of its period, as for a random walk, plus a small
//! per-second jitter. The price is defined for every whole second and computed in constant
//! time, so any candle, at any interval and any point in history, is computed on demand.
//! Candle highs and lows sample at most 60 points per candle (every second for one minute
//! candles), which keeps every request cheap.

use std::{sync::Arc, time::Duration};

use async_trait::async_trait;
use futures_util::{StreamExt, stream, stream::BoxStream};

use super::{seed, signed, unit, value_noise};
use crate::{
    clock::{Clock, Timer, Timestamp},
    market::{
        Candle, DataSource, Instrument, InstrumentId, InstrumentKind, Interval, MarketData,
        MarketUpdate, ProviderError, Ticker,
    },
};

/// History starts here (2024-01-01T00:00:00Z), so paging back ends.
pub const LISTED_AT_SECONDS: i64 = 1_704_067_200;
const DAY_SECONDS: f64 = 86_400.0;
const OCTAVE_PERIODS: [f64; 10] = [
    20.0,
    80.0,
    320.0,
    1_280.0,
    5_120.0,
    20_480.0,
    81_920.0,
    327_680.0,
    1_310_720.0,
    5_242_880.0,
];
const SAMPLES_PER_CANDLE: i64 = 60;
const TICKER_SAMPLE_SECONDS: i64 = 60;

struct Profile {
    id: &'static str,
    base: &'static str,
    name: &'static str,
    quote: &'static str,
    kind: InstrumentKind,
    price_decimals: u8,
    /// Price around which the simulation wanders.
    price: f64,
    /// Typical daily move of log price.
    daily_volatility: f64,
    /// Mean traded volume per second, in the base asset.
    volume_per_second: f64,
}

/// Every simulated instrument trades on this venue, so nothing mistakes it for a real one.
const VENUE: &str = "Simulated";

const PROFILES: [Profile; 14] = [
    Profile {
        id: "BTC-PERP",
        base: "BTC",
        name: "Bitcoin",
        quote: "USDC",
        kind: InstrumentKind::Perpetual,
        price_decimals: 1,
        price: 97_500.0,
        daily_volatility: 0.032,
        volume_per_second: 0.9,
    },
    Profile {
        id: "ETH-PERP",
        base: "ETH",
        name: "Ethereum",
        quote: "USDC",
        kind: InstrumentKind::Perpetual,
        price_decimals: 2,
        price: 3_450.0,
        daily_volatility: 0.04,
        volume_per_second: 11.0,
    },
    Profile {
        id: "SOL-PERP",
        base: "SOL",
        name: "Solana",
        quote: "USDC",
        kind: InstrumentKind::Perpetual,
        price_decimals: 3,
        price: 182.0,
        daily_volatility: 0.055,
        volume_per_second: 150.0,
    },
    Profile {
        id: "HYPE-PERP",
        base: "HYPE",
        name: "Hyperliquid",
        quote: "USDC",
        kind: InstrumentKind::Perpetual,
        price_decimals: 3,
        price: 41.2,
        daily_volatility: 0.07,
        volume_per_second: 480.0,
    },
    Profile {
        id: "XRP-PERP",
        base: "XRP",
        name: "XRP",
        quote: "USDC",
        kind: InstrumentKind::Perpetual,
        price_decimals: 4,
        price: 2.31,
        daily_volatility: 0.05,
        volume_per_second: 9_000.0,
    },
    Profile {
        id: "DOGE-PERP",
        base: "DOGE",
        name: "Dogecoin",
        quote: "USDC",
        kind: InstrumentKind::Perpetual,
        price_decimals: 5,
        price: 0.3812,
        daily_volatility: 0.065,
        volume_per_second: 60_000.0,
    },
    Profile {
        id: "LINK-PERP",
        base: "LINK",
        name: "Chainlink",
        quote: "USDC",
        kind: InstrumentKind::Perpetual,
        price_decimals: 3,
        price: 22.4,
        daily_volatility: 0.055,
        volume_per_second: 700.0,
    },
    Profile {
        id: "AVAX-PERP",
        base: "AVAX",
        name: "Avalanche",
        quote: "USDC",
        kind: InstrumentKind::Perpetual,
        price_decimals: 3,
        price: 38.6,
        daily_volatility: 0.06,
        volume_per_second: 420.0,
    },
    Profile {
        id: "SUI-PERP",
        base: "SUI",
        name: "Sui",
        quote: "USDC",
        kind: InstrumentKind::Perpetual,
        price_decimals: 4,
        price: 4.12,
        daily_volatility: 0.07,
        volume_per_second: 3_800.0,
    },
    Profile {
        id: "ARB-PERP",
        base: "ARB",
        name: "Arbitrum",
        quote: "USDC",
        kind: InstrumentKind::Perpetual,
        price_decimals: 4,
        price: 0.812,
        daily_volatility: 0.065,
        volume_per_second: 12_000.0,
    },
    Profile {
        id: "BTC-USDC",
        base: "BTC",
        name: "Bitcoin",
        quote: "USDC",
        kind: InstrumentKind::Spot,
        price_decimals: 2,
        price: 97_480.0,
        daily_volatility: 0.032,
        volume_per_second: 0.12,
    },
    Profile {
        id: "ETH-USDC",
        base: "ETH",
        name: "Ethereum",
        quote: "USDC",
        kind: InstrumentKind::Spot,
        price_decimals: 2,
        price: 3_448.0,
        daily_volatility: 0.04,
        volume_per_second: 1.6,
    },
    Profile {
        id: "SOL-USDC",
        base: "SOL",
        name: "Solana",
        quote: "USDC",
        kind: InstrumentKind::Spot,
        price_decimals: 3,
        price: 181.9,
        daily_volatility: 0.055,
        volume_per_second: 24.0,
    },
    Profile {
        id: "HYPE-USDC",
        base: "HYPE",
        name: "Hyperliquid",
        quote: "USDC",
        kind: InstrumentKind::Spot,
        price_decimals: 3,
        price: 41.18,
        daily_volatility: 0.07,
        volume_per_second: 90.0,
    },
];

/// One simulated instrument: its profile and derived seeds.
#[derive(Clone, Copy)]
struct Series {
    profile: &'static Profile,
    seed: u64,
}

impl Series {
    fn find(id: &InstrumentId) -> Option<Self> {
        PROFILES
            .iter()
            .find(|profile| profile.id == id.as_str())
            .map(|profile| Self {
                profile,
                seed: seed(profile.id),
            })
    }

    fn instrument(profile: &Profile) -> Instrument {
        Instrument {
            // Profile ids are constants covered by a test.
            id: InstrumentId::parse(profile.id).unwrap_or_else(|| unreachable!()),
            base: profile.base.to_owned(),
            name: profile.name.to_owned(),
            quote: profile.quote.to_owned(),
            kind: profile.kind,
            price_decimals: profile.price_decimals,
            venue: VENUE.to_owned(),
        }
    }

    /// Unrounded price at a whole second.
    fn price(self, second: i64) -> f64 {
        let time = second as f64;
        let volatility = self.profile.daily_volatility;
        let mut log_offset = 0.0;
        for (octave, period) in OCTAVE_PERIODS.iter().enumerate() {
            let octave_seed = self.seed.wrapping_add((octave as u64 + 1) << 56);
            let phase = unit(octave_seed, -1);
            let amplitude = volatility * (period / DAY_SECONDS).sqrt();
            log_offset += amplitude * value_noise(octave_seed, time / period + phase);
        }
        log_offset += 0.5 * volatility * (1.0 / DAY_SECONDS).sqrt() * signed(!self.seed, second);
        self.profile.price * log_offset.exp()
    }

    fn round(self, price: f64) -> f64 {
        let scale = 10f64.powi(i32::from(self.profile.price_decimals));
        (price * scale).round() / scale
    }

    /// Traded volume between `start` and `end` seconds of the candle that opens at `start`.
    fn volume(self, start: i64, width: i64, end: i64) -> f64 {
        let activity = 0.45 + 1.1 * unit(self.seed ^ width as u64, start / width);
        let volume = self.profile.volume_per_second * (end - start) as f64 * activity;
        (volume * 1_000.0).round() / 1_000.0
    }

    /// The candle opening at `start`, as of `now` (both in seconds).
    fn candle(self, start: i64, width: i64, now: i64) -> Candle {
        let end = (start + width).min(now + 1);
        let last = end - 1;
        let step = (width / SAMPLES_PER_CANDLE).max(1);
        let open = self.price(start);
        let close = self.price(last);
        let (mut high, mut low) = (open.max(close), open.min(close));
        let mut second = start + step;
        while second < last {
            let price = self.price(second);
            high = high.max(price);
            low = low.min(price);
            second += step;
        }
        Candle {
            time_ms: Timestamp::from_unix_ms(start * 1000),
            open: self.round(open),
            high: self.round(high),
            low: self.round(low),
            close: self.round(close),
            volume: self.volume(start, width, end),
        }
    }

    fn ticker(self, now: i64) -> Ticker {
        let day = DAY_SECONDS as i64;
        let start = now - day;
        let last = self.price(now);
        let (mut high, mut low) = (last, last);
        let mut second = start;
        while second < now {
            let price = self.price(second);
            high = high.max(price);
            low = low.min(price);
            second += TICKER_SAMPLE_SECONDS;
        }
        let hour = 3_600;
        let first_hour = start.div_euclid(hour) * hour;
        let volume_24h = (0..=24)
            .map(|index| {
                let open = first_hour + index * hour;
                let from = open.max(start);
                let to = (open + hour).min(now + 1);
                if to <= from {
                    0.0
                } else {
                    self.volume(open, hour, open + (to - from))
                }
            })
            .sum::<f64>();
        Ticker {
            time_ms: Timestamp::from_unix_ms(now * 1000),
            last: self.round(last),
            open_24h: self.round(self.price(start)),
            high_24h: self.round(high),
            low_24h: self.round(low),
            volume_24h: (volume_24h * 1_000.0).round() / 1_000.0,
        }
    }
}

fn seconds(time: Timestamp) -> i64 {
    time.unix_ms().div_euclid(1000)
}

/// Opening second of the candle containing `second`.
fn candle_start(second: i64, width: i64) -> i64 {
    second.div_euclid(width) * width
}

/// Simulated market data for six spot and perpetual instruments.
pub struct MockMarket {
    clock: Arc<dyn Clock>,
    timer: Arc<dyn Timer>,
}

impl MockMarket {
    /// Live updates arrive once per simulated second.
    pub const TICK: Duration = Duration::from_secs(1);

    pub fn new(clock: Arc<dyn Clock>, timer: Arc<dyn Timer>) -> Self {
        Self { clock, timer }
    }
}

#[async_trait]
impl MarketData for MockMarket {
    fn source(&self) -> DataSource {
        DataSource::Simulated
    }

    async fn instruments(&self) -> Result<Vec<Instrument>, ProviderError> {
        Ok(PROFILES.iter().map(Series::instrument).collect())
    }

    async fn candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        before: Option<Timestamp>,
        limit: u32,
    ) -> Result<Option<Vec<Candle>>, ProviderError> {
        let Some(series) = Series::find(id) else {
            return Ok(None);
        };
        let width = interval.seconds();
        let now = seconds(self.clock.now());
        // A candle is included when it opens strictly before `before`.
        let latest = before.map_or(now, |before| {
            (before.unix_ms() - 1).div_euclid(1000).min(now)
        });
        let last = candle_start(latest, width);
        let listed = candle_start(LISTED_AT_SECONDS + width - 1, width);
        let first = (last - (i64::from(limit) - 1) * width).max(listed);
        if last < first {
            return Ok(Some(Vec::new()));
        }
        let count = (last - first) / width + 1;
        Ok(Some(
            (0..count)
                .map(|index| series.candle(first + index * width, width, now))
                .collect(),
        ))
    }

    async fn ticker(&self, id: &InstrumentId) -> Result<Option<Ticker>, ProviderError> {
        Ok(Series::find(id).map(|series| series.ticker(seconds(self.clock.now()))))
    }

    fn updates(
        &self,
        id: &InstrumentId,
        interval: Interval,
    ) -> BoxStream<'static, Result<MarketUpdate, ProviderError>> {
        let Some(series) = Series::find(id) else {
            return stream::once(async { Err(ProviderError) }).boxed();
        };
        let clock = self.clock.clone();
        let timer = self.timer.clone();
        let width = interval.seconds();
        stream::unfold(None::<i64>, move |previous| {
            let clock = clock.clone();
            let timer = timer.clone();
            async move {
                if previous.is_some() {
                    // Wake just after the next whole second, when the simulated price moves.
                    let into_second = clock.now().unix_ms().rem_euclid(1000);
                    let wait = u64::try_from(1000 - into_second).unwrap_or(1000) + 5;
                    timer.sleep(Duration::from_millis(wait)).await;
                }
                let now = seconds(clock.now());
                let start = candle_start(now, width);
                let closed = previous
                    .filter(|previous| *previous < start)
                    .map(|previous| series.candle(previous, width, now));
                let update = MarketUpdate {
                    closed,
                    candle: series.candle(start, width, now),
                    ticker: series.ticker(now),
                };
                Some((Ok(update), Some(start)))
            }
        })
        .boxed()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn series(id: &str) -> Series {
        Series::find(&InstrumentId::parse(id).unwrap()).unwrap()
    }

    const NOW: i64 = 1_800_000_000;

    #[test]
    fn every_profile_has_a_valid_id() {
        for profile in &PROFILES {
            assert_eq!(Series::instrument(profile).id.as_str(), profile.id);
        }
    }

    #[test]
    fn candles_are_consistent_and_rounded_to_the_tick() {
        for profile in &PROFILES {
            let series = series(profile.id);
            for width in [60, 3_600, 86_400] {
                for index in 0..50 {
                    let candle =
                        series.candle(candle_start(NOW, width) - index * width, width, NOW);
                    assert!(candle.low <= candle.open.min(candle.close));
                    assert!(candle.high >= candle.open.max(candle.close));
                    assert!(candle.volume > 0.0);
                    assert_eq!(series.round(candle.close), candle.close);
                }
            }
        }
    }

    #[test]
    fn prices_stay_near_the_profile_and_move_like_a_market() {
        let btc = series("BTC-PERP");
        let mut daily_moves = Vec::new();
        for day in 0..365 {
            let start = NOW - day * 86_400;
            let ratio = btc.price(start) / btc.profile.price;
            assert!((0.4..2.5).contains(&ratio), "price ratio {ratio}");
            daily_moves.push((btc.price(start) / btc.price(start - 86_400)).ln().abs());
        }
        let mean = daily_moves.iter().sum::<f64>() / daily_moves.len() as f64;
        assert!((0.003..0.08).contains(&mean), "mean daily move {mean}");
        // Consecutive seconds differ, so live ticks visibly move.
        assert_ne!(btc.price(NOW), btc.price(NOW + 1));
    }

    #[test]
    fn a_closed_candle_matches_the_forming_candle_at_its_last_second() {
        let eth = series("ETH-PERP");
        let start = candle_start(NOW, 60);
        assert_eq!(
            eth.candle(start, 60, start + 59),
            eth.candle(start, 60, NOW + 600)
        );
        let ticker = eth.ticker(NOW);
        assert!(ticker.low_24h <= ticker.last && ticker.last <= ticker.high_24h);
        assert!(ticker.volume_24h > 0.0);
    }
}
