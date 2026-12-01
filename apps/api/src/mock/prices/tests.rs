use std::sync::atomic::Ordering;

use super::{fixture::FixtureMarket, *};

/// 2026-11-28T12:00:30Z.
const NOW: i64 = 1_795_867_230_000;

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
