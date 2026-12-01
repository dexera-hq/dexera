use std::sync::atomic::Ordering;

use super::*;
use crate::{
    market::{Interval, MarketData},
    mock::prices::fixture::FixtureMarket,
    portfolio::{MAX_TRADES, PortfolioQuery, calculate::calculate},
};

/// 2027-01-15T08:00:00Z.
const NOW: i64 = 1_800_000_000_000;
const HOUR_MS: i64 = 3_600_000;

fn portfolio(market: &Arc<FixtureMarket>) -> MockPortfolio {
    MockPortfolio::new(Arc::new(DemoPrices::new(Some(
        market.clone() as Arc<dyn MarketData>
    ))))
}

fn at(ms: i64) -> Timestamp {
    Timestamp::from_unix_ms(ms)
}

fn units(price: f64) -> i64 {
    exact(price).unwrap().units()
}

/// The account's cash at `t` by the records' own ledger: opening cash, then every fee and
/// closed result after the first observation up to `t`.
fn cash_at(records: &PortfolioRecords, t: Timestamp) -> Amount {
    let first = records.observations[0].at;
    let mut cash = records.opening_cash;
    for trade in &records.trades {
        if trade.entry_at > first && trade.entry_at <= t {
            cash = cash.checked_sub(trade.entry_fee).unwrap();
        }
        if let Some(exit) = &trade.exit
            && exit.at_ms <= t
        {
            cash = cash
                .checked_add(gross(trade, exit.price).unwrap())
                .unwrap()
                .checked_sub(exit.fee.unwrap())
                .unwrap();
        }
    }
    cash
}

#[tokio::test]
async fn trades_are_owner_specific_bounded_and_priced_by_the_market() {
    let market = Arc::new(FixtureMarket::at(NOW));
    let owner = AccountId::new();
    let records = portfolio(&market).records(owner, at(NOW)).await.unwrap();
    assert_eq!(
        records.prices,
        PortfolioPrices {
            source: DataSource::Hyperliquid,
            as_of_ms: at(NOW),
            stale: false
        }
    );
    assert_eq!(records.observations.len(), 61);
    assert!(records.trades.len() <= MAX_TRADES);
    for trade in &records.trades {
        let entry = FixtureMarket::hour_price(&trade.asset, trade.entry_at.unix_ms());
        assert_eq!(trade.entry_price.units(), units(entry));
        if let Some(exit) = &trade.exit {
            let price = FixtureMarket::hour_price(&trade.asset, exit.at_ms.unix_ms());
            assert_eq!(exit.price.units(), units(price));
        }
    }
    // Earlier daily marks are hourly opens; the latest is the live price.
    let latest = records.observations.last().unwrap();
    assert_eq!(
        latest.prices["BTC-PERP"].units(),
        units(FixtureMarket::live_price("BTC", NOW))
    );
    let day_before = &records.observations[59];
    assert_eq!(
        day_before.prices["BTC-PERP"].units(),
        units(FixtureMarket::hour_price(
            "BTC",
            Interval::OneHour.open_of(day_before.at.unix_ms())
        ))
    );
    let snapshot = calculate(&records, &PortfolioQuery::default(), at(NOW)).unwrap();
    assert!(!snapshot.positions.is_empty());
    for position in &snapshot.positions {
        let live = FixtureMarket::live_price(&position.trade.asset, NOW);
        assert_eq!(position.mark_price.units(), units(live));
    }
    // Another isolate computes the same records; another owner gets other trades.
    let again = portfolio(&market).records(owner, at(NOW)).await.unwrap();
    let ids = |records: &PortfolioRecords| {
        records
            .trades
            .iter()
            .map(|t| (t.id.clone(), t.entry_price.units()))
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(&records), ids(&again));
    assert_eq!(records.opening_cash, again.opening_cash);
    let other = portfolio(&market)
        .records(AccountId::new(), at(NOW))
        .await
        .unwrap();
    assert_ne!(records.trades[0].id, other.trades[0].id);
}

#[tokio::test]
async fn warm_reads_do_not_read_candles_again() {
    let market = Arc::new(FixtureMarket::at(NOW));
    let mock = portfolio(&market);
    let owner = AccountId::new();
    mock.records(owner, at(NOW)).await.unwrap();
    let candles = market.candle_reads.load(Ordering::SeqCst);
    assert_eq!(candles, ASSETS.len());
    for step in 1..=12 {
        let now = NOW + step * 5_000;
        market.set_now(now);
        mock.records(owner, at(now)).await.unwrap();
        mock.records(AccountId::new(), at(now)).await.unwrap();
    }
    assert_eq!(market.candle_reads.load(Ordering::SeqCst), candles);
    // One quote read every five seconds, whoever asks.
    assert_eq!(market.quote_reads.load(Ordering::SeqCst), 13);
}

#[tokio::test]
async fn reads_in_a_day_share_one_ledger_and_executions_never_change() {
    let market = Arc::new(FixtureMarket::at(NOW));
    let mock = portfolio(&market);
    let owner = AccountId::new();
    let before = mock.records(owner, at(NOW)).await.unwrap();
    // Six hours later, the same UTC day: the opening cash is what the earlier ledger says.
    let later = NOW + 6 * HOUR_MS;
    market.set_now(later);
    let after = mock.records(owner, at(later)).await.unwrap();
    assert_eq!(
        after.opening_cash,
        cash_at(&before, after.observations[0].at)
    );
    assert!(
        after
            .trades
            .iter()
            .any(|t| !before.trades.iter().any(|old| old.id == t.id))
    );
    // Days later, executions keep their prices and open trades have closed.
    let days = NOW + 2 * 86_400_000;
    market.set_now(days);
    let closed = mock.records(owner, at(days)).await.unwrap();
    for trade in &before.trades {
        let Some(same) = closed.trades.iter().find(|t| t.id == trade.id) else {
            continue;
        };
        assert_eq!(same.entry_price, trade.entry_price);
        assert_eq!(same.quantity, trade.quantity);
        if let Some(exit) = &trade.exit {
            assert_eq!(same.exit.as_ref().unwrap().price, exit.price);
        }
    }
    assert!(before.trades.iter().filter(|t| t.exit.is_none()).all(|t| {
        closed
            .trades
            .iter()
            .any(|new| new.id == t.id && new.exit.is_some())
    }));
}

#[tokio::test]
async fn midnight_reads_match_a_cold_isolate_and_young_history_is_short() {
    let midnight = NOW.div_euclid(86_400_000) * 86_400_000 + 86_400_000;
    let market = Arc::new(FixtureMarket::at(midnight - 5_000));
    let mock = portfolio(&market);
    let owner = AccountId::new();
    let before = mock.records(owner, at(midnight - 5_000)).await.unwrap();
    market.set_now(midnight);
    let after = mock.records(owner, at(midnight)).await.unwrap();
    assert_eq!(after.observations.len(), 61);
    assert!(
        after
            .trades
            .iter()
            .any(|t| t.entry_at == at(midnight) && !before.trades.iter().any(|old| old.id == t.id))
    );
    let cold = portfolio(&market)
        .records(owner, at(midnight))
        .await
        .unwrap();
    let query = PortfolioQuery::default();
    assert_eq!(
        serde_json::to_value(calculate(&after, &query, at(midnight)).unwrap()).unwrap(),
        serde_json::to_value(calculate(&cold, &query, at(midnight)).unwrap()).unwrap()
    );

    let young = START_MS + 10 * 86_400_000;
    let market = Arc::new(FixtureMarket::at(young));
    let records = portfolio(&market).records(owner, at(young)).await.unwrap();
    assert_eq!(records.observations.len(), 11);
}

#[tokio::test]
async fn a_failing_market_leaves_stale_or_simulated_prices_labeled() {
    let market = Arc::new(FixtureMarket::at(NOW));
    let mock = portfolio(&market);
    let owner = AccountId::new();
    mock.records(owner, at(NOW)).await.unwrap();

    // Warm, then failing: the cached prices stay, labeled with when they were read.
    market.fail(true);
    let later = NOW + 2 * 60_000;
    market.set_now(later);
    let stale = mock.records(owner, at(later)).await.unwrap();
    assert_eq!(stale.prices.source, DataSource::Hyperliquid);
    assert!(stale.prices.stale);
    assert_eq!(stale.prices.as_of_ms, at(NOW));
    let snapshot = calculate(&stale, &PortfolioQuery::default(), at(later)).unwrap();
    assert!(snapshot.prices.stale);
    // Past the next slot, new executions take the last known price until the hour is read.
    let next_slot = NOW + 6 * HOUR_MS + 60_000;
    market.set_now(next_slot);
    let waiting = mock.records(owner, at(next_slot)).await.unwrap();
    assert!(waiting.prices.stale);

    // Cold and failing: the market mock prices everything, and says so.
    let cold = portfolio(&market).records(owner, at(later)).await.unwrap();
    assert_eq!(
        cold.prices,
        PortfolioPrices {
            source: DataSource::Simulated,
            as_of_ms: at(later),
            stale: true
        }
    );
    let snapshot = calculate(&cold, &PortfolioQuery::default(), at(later)).unwrap();
    for position in &snapshot.positions {
        let tick = perpetual_price(
            &crate::market::InstrumentId::parse(&position.trade.instrument).unwrap(),
            later / 1000,
        )
        .unwrap();
        assert_eq!(position.mark_price.units(), units(tick));
    }

    // Recovered: real prices again.
    market.fail(false);
    let recovered_at = next_slot + 60_000;
    market.set_now(recovered_at);
    let recovered = mock.records(owner, at(recovered_at)).await.unwrap();
    assert!(!recovered.prices.stale);
}
