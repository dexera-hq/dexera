use std::sync::atomic::Ordering;

use super::{fixture::FixtureMarket, *};
use crate::clock::DAY;

/// 2026-11-28T12:00:30Z.
const NOW: i64 = 1_795_867_230_000;
const DAY_MS: i64 = 86_400_000;

fn prices(market: &Arc<FixtureMarket>) -> DemoPrices {
    DemoPrices::new(Some(market.clone() as Arc<dyn MarketData>))
}

#[tokio::test]
async fn live_quotes_are_shared_for_a_few_seconds_and_kept_when_a_read_fails() {
    let market = Arc::new(FixtureMarket::at(NOW));
    let prices = prices(&market);
    let now = Timestamp::from_unix_ms(NOW);
    let quotes = prices.live(now).await;
    assert_eq!(quotes.len(), ASSETS.len());
    assert_eq!(
        quotes["BTC"].price.last,
        FixtureMarket::live_price("BTC", NOW)
    );
    prices.live(now + Duration::from_secs(4)).await;
    assert_eq!(market.quote_reads.load(Ordering::SeqCst), 1);

    market.fail(true);
    let later = now + LIVE_TTL;
    let kept = prices.live(later).await;
    assert_eq!(market.quote_reads.load(Ordering::SeqCst), 2);
    // The previous quotes stay, with the time they were read.
    assert_eq!(kept["BTC"].read_at, now);
}

#[tokio::test]
async fn hourly_candles_are_read_once_then_only_new_hours() {
    let market = Arc::new(FixtureMarket::at(NOW));
    let prices = prices(&market);
    let now = Timestamp::from_unix_ms(NOW);
    let from = now - Duration::from_millis(62 * DAY_MS as u64);
    let hourly = prices.hourly(from, now, now).await;
    assert!(!hourly.stale);
    assert_eq!(hourly.assets.len(), ASSETS.len());
    assert_eq!(market.candle_reads.load(Ordering::SeqCst), ASSETS.len());
    let first = market.candle_hours.load(Ordering::SeqCst);
    assert_eq!(first, ASSETS.len() * (62 * 24 + 1));
    let btc = &hourly.assets["BTC"];
    let hour = Interval::OneHour.open_of(NOW - 5 * HOUR_MS);
    assert_eq!(
        btc.at(hour + 1_234),
        Some(FixtureMarket::hour_price("BTC", hour))
    );
    assert_eq!(btc.at(from.unix_ms() - 2 * DAY_MS), None);

    // Within the hour nothing is read again.
    prices
        .hourly(from, now, now + Duration::from_secs(600))
        .await;
    assert_eq!(market.candle_reads.load(Ordering::SeqCst), ASSETS.len());

    // Six hours later only the new hours are read, from the last cached one.
    let later = now + Duration::from_millis(6 * HOUR_MS as u64);
    market.set_now(later.unix_ms());
    let moved = prices
        .hourly(
            from + Duration::from_millis(6 * HOUR_MS as u64),
            later,
            later,
        )
        .await;
    assert!(!moved.stale);
    assert_eq!(market.candle_reads.load(Ordering::SeqCst), 2 * ASSETS.len());
    assert_eq!(
        market.candle_hours.load(Ordering::SeqCst) - first,
        ASSETS.len() * 7
    );
    assert_eq!(
        moved.assets["ETH"].at(later.unix_ms()),
        Some(FixtureMarket::hour_price(
            "ETH",
            Interval::OneHour.open_of(later.unix_ms())
        ))
    );
}

#[tokio::test]
async fn a_failed_read_keeps_the_cache_reports_stale_and_waits_before_retrying() {
    let market = Arc::new(FixtureMarket::at(NOW));
    let prices = prices(&market);
    let now = Timestamp::from_unix_ms(NOW);
    let from = now - Duration::from_millis(10 * DAY_MS as u64);
    prices.hourly(from, now, now).await;

    market.fail(true);
    let later = now + Duration::from_millis(2 * HOUR_MS as u64);
    market.set_now(later.unix_ms());
    let stale = prices.hourly(from, later, later).await;
    assert!(stale.stale);
    assert_eq!(stale.assets.len(), ASSETS.len());
    // Past the last hour read, the latest close stands in.
    let (close, read_at) = stale.assets["SOL"].latest().unwrap();
    assert_eq!(read_at, now);
    assert_eq!(stale.assets["SOL"].at(later.unix_ms()), Some(close));
    let reads = market.candle_reads.load(Ordering::SeqCst);
    prices
        .hourly(from, later, later + Duration::from_secs(10))
        .await;
    assert_eq!(market.candle_reads.load(Ordering::SeqCst), reads);

    market.fail(false);
    let fresh = prices.hourly(from, later, later + RETRY).await;
    assert!(!fresh.stale);
}

#[tokio::test]
async fn a_cold_failure_and_no_market_have_no_prices() {
    let market = Arc::new(FixtureMarket::at(NOW));
    market.fail(true);
    let now = Timestamp::from_unix_ms(NOW);
    let cold = prices(&market).hourly(now - DAY, now, now).await;
    assert!(cold.stale && cold.assets.is_empty());
    assert!(prices(&market).live(now).await.is_empty());

    let none = DemoPrices::new(None);
    assert!(none.live(now).await.is_empty());
    assert!(none.hourly(now - DAY, now, now).await.assets.is_empty());
    assert_eq!(none.source(), None);
}
