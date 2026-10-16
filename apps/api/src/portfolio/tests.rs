use std::collections::BTreeMap;

use serde_json::{Value, json};

use super::{
    amount::{
        PortfolioAmount as Amount, PortfolioPrice as Price, PortfolioQuantity as Quantity, marked,
    },
    calculate::{calculate, relative_change, statistics},
    *,
};
use crate::{
    clock::Timestamp,
    market::{InstrumentId, InstrumentKind},
    mock::portfolio::MockPortfolio,
    store::AccountId,
};

const DAY: i64 = 86_400_000;
const NOW: Timestamp = Timestamp::from_unix_ms(1_800_000_000_000);

fn date(value: &Value) -> Timestamp {
    let text = value.as_str().unwrap();
    assert_eq!(&text[..4], "2026");
    let month: usize = text[5..7].parse().unwrap();
    let day: i64 = text[8..10].parse().unwrap();
    let before = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334][month - 1];
    Timestamp::from_unix_ms(1_767_225_600_000 + (before + day - 1) * DAY)
}

fn fixture() -> PortfolioRecords {
    let fixture: Value =
        serde_json::from_str(include_str!("../../tests/fixtures/portfolio-v1.json")).unwrap();
    PortfolioRecords {
        source: PortfolioSource::Simulated,
        opening_cash: Amount::new(fixture["initialBalanceCents"].as_i64().unwrap()).unwrap(),
        observations: fixture["points"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| MarkObservation {
                at: date(&p["date"]),
                prices: p["prices"]
                    .as_object()
                    .unwrap()
                    .iter()
                    .map(|(symbol, price)| {
                        (
                            format!("{symbol}-PERP"),
                            Price::new(price.as_i64().unwrap() * 1_000_000).unwrap(),
                        )
                    })
                    .collect(),
            })
            .collect(),
        trades: fixture["trades"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| TradeRecord {
                id: t["id"].as_str().unwrap().into(),
                asset: t["asset"].as_str().unwrap().into(),
                instrument: InstrumentId::of(
                    t["asset"].as_str().unwrap(),
                    "USD",
                    InstrumentKind::Perpetual,
                )
                .unwrap(),
                side: PortfolioSide::parse(t["side"].as_str().unwrap()).unwrap(),
                quantity: Quantity::new(t["quantityMicros"].as_i64().unwrap()).unwrap(),
                entry_at: date(&t["entryDate"]),
                entry_price: Price::new(t["entryPriceCents"].as_i64().unwrap() * 1_000_000)
                    .unwrap(),
                entry_fee: Amount::new(t["entryFeeCents"].as_i64().unwrap()).unwrap(),
                note: t["note"].as_str().unwrap().into(),
                exit: (!t["exit"].is_null()).then(|| PortfolioExit {
                    at_ms: date(&t["exit"]["date"]),
                    price: Price::new(t["exit"]["priceCents"].as_i64().unwrap() * 1_000_000)
                        .unwrap(),
                    fee: Amount::new(t["exit"]["feeCents"].as_i64().unwrap()).unwrap(),
                }),
            })
            .collect(),
    }
}

fn read(records: &PortfolioRecords, period: PortfolioPeriod) -> PortfolioSnapshot {
    calculate(
        records,
        &PortfolioQuery {
            period,
            ..Default::default()
        },
        Timestamp::from_unix_ms(2_000_000_000_000),
    )
    .unwrap()
}

fn close(actual: f64, expected: &Value) {
    assert!(
        (actual - expected.as_f64().unwrap()).abs() < 1e-9,
        "{actual} != {expected}"
    );
}

#[test]
fn the_original_fixture_retains_every_periods_accounting_statistics_curves_and_contributions() {
    // Golden values were captured from the existing independently tested TS projections
    // before removing them. The JSON is test-only, never loaded by the application.
    let expected: Value =
        serde_json::from_str(include_str!("../../tests/fixtures/portfolio-expected.json")).unwrap();
    let records = fixture();
    for period in PortfolioPeriod::ALL {
        let result = read(&records, *period);
        let prior = &expected[period.as_str()];
        let stats = &result.stats;
        for (value, name) in [
            (stats.winning, "winningCents"),
            (stats.losing, "losingCents"),
            (stats.realized, "realizedCents"),
            (stats.gross_wins, "grossWinsCents"),
            (stats.gross_losses, "grossLossesCents"),
            (stats.fees, "feesCents"),
        ] {
            assert_eq!(
                value.units(),
                prior["stats"][name].as_i64().unwrap(),
                "{period:?}: {name}"
            );
        }
        assert_eq!(
            stats.average.unwrap().units(),
            prior["stats"]["averageCents"]
        );
        assert_eq!(stats.best.unwrap().units(), prior["stats"]["bestCents"]);
        assert_eq!(stats.worst.unwrap().units(), prior["stats"]["worstCents"]);
        close(stats.holding_days.unwrap(), &prior["stats"]["holdingDays"]);
        close(
            stats.profit_factor.unwrap(),
            &prior["stats"]["profitFactor"],
        );
        close(stats.payoff.unwrap(), &prior["stats"]["payoff"]);
        assert_eq!(stats.wins, prior["wins"]);
        assert_eq!(stats.losses, prior["losses"]);
        assert_eq!(result.insights.change.units(), prior["changeCents"]);
        close(result.max_drawdown_pct.unwrap(), &prior["maxDrawdownPct"]);
        close(result.changes.equity.unwrap(), &prior["changes"]["equity"]);
        for (value, key) in [
            (result.changes.realized, "realized"),
            (result.changes.unrealized, "unrealized"),
            (result.changes.drawdown, "drawdown"),
        ] {
            if let Some(value) = value {
                close(value, &prior["changes"][key]);
            } else {
                assert!(prior["changes"][key].is_null());
            }
        }
        for (curve, golden) in [
            (&result.curve, &prior["curve"]),
            (
                result.previous.as_ref().unwrap_or(&Vec::new()),
                &prior["previous"],
            ),
        ] {
            if golden.is_null() {
                assert!(curve.is_empty());
                continue;
            }
            assert_eq!(curve.len(), golden.as_array().unwrap().len());
            let baseline = golden[0]["realizedCents"].as_i64().unwrap();
            for (point, expected) in curve.iter().zip(golden.as_array().unwrap()) {
                assert_eq!(point.cash.units(), expected["cashCents"]);
                assert_eq!(point.equity.units(), expected["equityCents"]);
                assert_eq!(point.unrealized.units(), expected["unrealizedCents"]);
                assert_eq!(
                    point.realized.units(),
                    expected["realizedCents"].as_i64().unwrap() - baseline
                );
                close(point.drawdown_pct, &expected["drawdownPct"]);
            }
        }
        for (movement, expected) in result
            .movements
            .iter()
            .zip(prior["movements"].as_array().unwrap())
        {
            assert_eq!(movement.kind.as_str(), expected["key"]);
            assert_eq!(movement.value.units(), expected["value"]);
            assert_eq!(movement.from.units(), expected["from"]);
            assert_eq!(movement.to.units(), expected["to"]);
            assert_eq!(
                Amount::sum(movement.entries.iter().map(|e| e.value)).unwrap(),
                movement.value
            );
            for (entry, expected) in movement
                .entries
                .iter()
                .zip(expected["entries"].as_array().unwrap())
            {
                assert_eq!(entry.id, expected["id"]);
                assert_eq!(entry.value.units(), expected["value"]);
            }
        }
        for (value, key) in [
            (result.exposure.long, "longCents"),
            (result.exposure.short, "shortCents"),
            (result.exposure.gross, "grossCents"),
            (result.exposure.net, "netCents"),
        ] {
            assert_eq!(value.units(), prior["exposure"][key]);
        }
        for asset in &result.assets {
            let expected = prior["assets"]
                .as_array()
                .unwrap()
                .iter()
                .find(|e| e["asset"] == asset.asset)
                .unwrap();
            assert_eq!(
                asset.values.iter().map(|v| v.units()).collect::<Vec<_>>(),
                expected["values"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|v| v.as_i64().unwrap())
                    .collect::<Vec<_>>()
            );
        }
    }
}

#[test]
fn exact_prices_round_signed_half_cents_symmetrically_and_reject_overflow() {
    let entry = Price::new(100 * Price::SCALE).unwrap();
    let up = Price::new(entry.units() + 1_000_000).unwrap();
    let half = Quantity::new(500_000).unwrap();
    assert_eq!(marked(entry, up, half, false).unwrap().units(), 1);
    assert_eq!(marked(entry, up, half, true).unwrap().units(), -1);
    assert_eq!(marked(entry, entry, half, true).unwrap().decimal(), "0.00");
    assert!(
        Amount::new(Amount::MAX)
            .unwrap()
            .checked_add(Amount::new(1).unwrap())
            .is_err()
    );
    assert!(
        marked(
            Price::default(),
            Price::new(Price::MAX).unwrap(),
            Quantity::new(Quantity::MAX).unwrap(),
            false
        )
        .is_err()
    );
    assert_eq!(serde_json::to_value(up).unwrap(), json!("100.01000000"));
    assert_eq!(serde_json::to_value(half).unwrap(), json!("0.500000"));
}

#[test]
fn empty_and_one_sided_samples_keep_undefined_ratios_explicit() {
    let empty = statistics(&[]).unwrap();
    assert_eq!(empty.count, 0);
    assert!(empty.win_rate.is_none() && empty.average.is_none() && empty.profit_factor.is_none());
    let records = fixture();
    for positive in [true, false] {
        let trades: Vec<_> = records
            .trades
            .iter()
            .filter(|t| t.exit.is_some() && (calculate::net(t).unwrap().units() > 0) == positive)
            .collect();
        let stats = statistics(&trades).unwrap();
        assert!(stats.payoff.is_none());
        if positive {
            assert!(stats.profit_factor.is_none());
        } else {
            assert_eq!(stats.profit_factor, Some(0.0));
        }
    }
    let empty_records = PortfolioRecords {
        source: PortfolioSource::Simulated,
        opening_cash: Amount::ZERO,
        observations: Vec::new(),
        trades: Vec::new(),
    };
    assert!(
        read(&empty_records, PortfolioPeriod::Month)
            .current
            .is_none()
    );
}

#[test]
fn zero_and_missing_references_do_not_manufacture_comparisons() {
    let amount = |value| Amount::new(value).unwrap();
    assert_eq!(relative_change(amount(1), None), None);
    assert_eq!(relative_change(amount(1), Some(amount(0))), None);
    assert_eq!(relative_change(amount(-50), Some(amount(-100))), Some(50.0));
    let mut records = fixture();
    records.observations.truncate(10);
    let end = records.observations.last().unwrap().at;
    records.trades.retain(|t| t.entry_at <= end);
    for trade in &mut records.trades {
        if trade.exit.as_ref().is_some_and(|e| e.at_ms > end) {
            trade.exit = None;
        }
    }
    assert!(read(&records, PortfolioPeriod::Week).previous.is_none());
    assert!(read(&fixture(), PortfolioPeriod::All).previous.is_none());
}

#[test]
fn history_filters_compose_without_changing_totals_or_asset_membership() {
    let records = fixture();
    let query = PortfolioQuery {
        period: PortfolioPeriod::All,
        search: " btc ".into(),
        side: Some(PortfolioSide::Short),
        outcome: PortfolioOutcome::Losses,
    };
    let actual = calculate(&records, &query, NOW).unwrap();
    let unfiltered = read(&records, PortfolioPeriod::All);
    assert_eq!(actual.stats.realized, unfiltered.stats.realized);
    assert_eq!(actual.visible_assets, unfiltered.visible_assets);
    assert!(!actual.filtered_ids.is_empty());
    let selected: Vec<_> = actual
        .trades
        .iter()
        .filter(|t| actual.filtered_ids.contains(&t.id))
        .collect();
    assert!(selected.iter().all(|t| t.asset == "BTC"
        && t.side == PortfolioSide::Short
        && t.net_pnl.unwrap().units() < 0));
    assert_eq!(
        actual.filtered_net,
        Amount::sum(selected.iter().map(|t| t.net_pnl.unwrap())).unwrap()
    );
}

#[test]
fn records_reject_duplicate_ids_gaps_missing_marks_future_events_and_invalid_amounts() {
    let records = fixture();
    let query = PortfolioQuery::default();
    let mut invalid = records.clone();
    invalid.trades.push(invalid.trades[0].clone());
    assert!(calculate(&invalid, &query, NOW).is_err());
    let mut invalid = records.clone();
    invalid.observations.remove(1);
    assert!(calculate(&invalid, &query, NOW).is_err());
    let mut invalid = records.clone();
    invalid.observations[1].prices = BTreeMap::new();
    assert!(calculate(&invalid, &query, NOW).is_err());
    let mut invalid = records.clone();
    invalid.trades[0].quantity = Quantity::default();
    assert!(calculate(&invalid, &query, NOW).is_err());
    let mut invalid = records.clone();
    invalid.trades[0].entry_fee = Amount::new(-1).unwrap();
    assert!(calculate(&invalid, &query, NOW).is_err());
    assert!(calculate(&records, &query, Timestamp::from_unix_ms(1)).is_err());
}

#[tokio::test]
async fn mock_is_account_specific_reconstructible_bounded_and_uses_perpetual_ticks() {
    let mock = MockPortfolio::default();
    let owner = AccountId::new();
    let records = mock.records(owner, NOW).await.unwrap();
    let first = calculate(&records, &PortfolioQuery::default(), NOW).unwrap();
    let repeated = read(
        &MockPortfolio::default().records(owner, NOW).await.unwrap(),
        PortfolioPeriod::Month,
    );
    assert_eq!(
        serde_json::to_value(&first).unwrap(),
        serde_json::to_value(repeated).unwrap()
    );
    let other = read(
        &mock.records(AccountId::new(), NOW).await.unwrap(),
        PortfolioPeriod::Month,
    );
    assert_ne!(first.trades[0].id, other.trades[0].id);
    assert_eq!(records.observations.len(), 61);
    assert!(records.trades.len() <= MAX_TRADES);
    for position in &first.positions {
        let quote =
            crate::mock::market::perpetual_price(&position.trade.instrument, NOW.unix_ms() / 1000)
                .unwrap();
        assert!((position.mark_price.units() as f64 / 100_000_000.0 - quote).abs() < 1e-8);
    }
}

#[tokio::test]
async fn window_rollover_carries_cash_and_closed_trades_and_never_rewrites_executions() {
    let mock = MockPortfolio::default();
    let owner = AccountId::new();
    let before = mock.records(owner, NOW).await.unwrap();
    let later = Timestamp::from_unix_ms(NOW.unix_ms() + DAY);
    let after = mock.records(owner, later).await.unwrap();
    let old = read(&before, PortfolioPeriod::All);
    let new = read(&after, PortfolioPeriod::All);
    // The same timestamps have exactly the same cash/equity across a shifted history.
    for (a, b) in old.curve.iter().skip(1).zip(&new.curve) {
        assert_eq!(a.at_ms, b.at_ms);
        assert_eq!(a.cash, b.cash);
        assert_eq!(a.equity, b.equity);
    }
    for trade in before.trades.iter().filter(|t| t.exit.is_some()) {
        if let Some(same) = after.trades.iter().find(|t| t.id == trade.id) {
            assert_eq!(same.entry_price, trade.entry_price);
            assert_eq!(
                same.exit.as_ref().unwrap().price,
                trade.exit.as_ref().unwrap().price
            );
        }
    }
    assert!(
        after
            .trades
            .iter()
            .any(|t| !before.trades.iter().any(|old| old.id == t.id))
    );
    let closed = mock
        .records(owner, Timestamp::from_unix_ms(NOW.unix_ms() + 2 * DAY))
        .await
        .unwrap();
    assert!(before.trades.iter().filter(|t| t.exit.is_none()).all(|t| {
        closed
            .trades
            .iter()
            .any(|new| new.id == t.id && new.exit.is_some())
    }));
}

#[test]
fn schemas_hold_collection_bounds_to_the_runtime_limits() {
    let doc = serde_json::to_value(crate::openapi()).unwrap();
    let props = &doc["components"]["schemas"]["PortfolioSnapshot"]["properties"];
    assert_eq!(props["curve"]["maxItems"], MAX_OBSERVATIONS);
    assert_eq!(props["trades"]["maxItems"], MAX_TRADES);
    assert_eq!(props["assets"]["maxItems"], MAX_ASSETS);
}

fn sample(prices_cents: &[i64]) -> PortfolioRecords {
    let start = Timestamp::from_unix_ms(1_790_000_000_000);
    PortfolioRecords {
        source: PortfolioSource::Simulated,
        opening_cash: Amount::new(100_000).unwrap(),
        trades: Vec::new(),
        observations: prices_cents
            .iter()
            .enumerate()
            .map(|(i, price)| MarkObservation {
                at: Timestamp::from_unix_ms(start.unix_ms() + i as i64 * DAY),
                prices: BTreeMap::from([(
                    "BTC-PERP".into(),
                    Price::new(price * 1_000_000).unwrap(),
                )]),
            })
            .collect(),
    }
}
fn execution(records: &PortfolioRecords, entry: usize, exit: Option<usize>) -> TradeRecord {
    TradeRecord {
        id: "trade-1".into(),
        asset: "BTC".into(),
        instrument: InstrumentId::of("BTC", "USDC", InstrumentKind::Perpetual).unwrap(),
        side: PortfolioSide::Long,
        quantity: Quantity::new(1_000_000).unwrap(),
        entry_at: records.observations[entry].at,
        entry_price: records.observations[entry].prices["BTC-PERP"],
        entry_fee: Amount::new(100).unwrap(),
        note: String::new(),
        exit: exit.map(|i| PortfolioExit {
            at_ms: records.observations[i].at,
            price: records.observations[i].prices["BTC-PERP"],
            fee: Amount::new(100).unwrap(),
        }),
    }
}
fn movement_values(snapshot: &PortfolioSnapshot) -> Vec<i64> {
    snapshot.movements.iter().map(|m| m.value.units()).collect()
}

#[test]
fn fees_leave_cash_on_payment_dates_once_and_net_outcomes_include_them() {
    let mut records = sample(&[10_000, 10_000, 11_000]);
    records.trades.push(execution(&records, 1, Some(2)));
    let all = read(&records, PortfolioPeriod::All);
    assert_eq!(all.curve[1].cash.units(), 99_900);
    assert_eq!(all.curve[1].equity.units(), 99_900);
    assert_eq!(all.curve[2].cash.units(), 100_800);
    assert_eq!(all.stats.realized.units(), 800);
    assert_eq!(all.stats.fees.units(), 200);
    assert_eq!(all.max_drawdown_pct, Some(-0.1));
    records.trades[0].exit.as_mut().unwrap().price = Price::new(10_100 * 1_000_000).unwrap();
    let small = read(&records, PortfolioPeriod::All);
    assert_eq!(small.stats.losses, 1);
    assert_eq!(movement_values(&small), [100_000, 100, 0, 0, -200, 99_900]);
    assert!(small.insights.unrealized_share_pct.is_none());
    assert_eq!(small.insights.fees_to_gains_pct, Some(200.0));
    records.trades[0].entry_fee = Amount::ZERO;
    let flat = read(&records, PortfolioPeriod::All);
    assert_eq!((flat.stats.wins, flat.stats.losses), (0, 0));
    assert_eq!(flat.stats.average, Some(Amount::ZERO));
    assert!(flat.stats.average_win.is_none() && flat.stats.average_loss.is_none());
}

#[test]
fn net_statistics_include_gross_winners_overcome_by_fees_and_signed_rounding() {
    let mut records = sample(&[10_000, 10_000, 10_000, 11_000]);
    let mut win = execution(&records, 1, Some(3));
    let mut small = win.clone();
    small.id = "small".into();
    small.exit.as_mut().unwrap().price = Price::new(10_100 * 1_000_000).unwrap();
    let mut loss = win.clone();
    loss.id = "loss".into();
    loss.side = PortfolioSide::Short;
    records.trades = vec![win.clone(), small, loss];
    let stats = read(&records, PortfolioPeriod::All).stats;
    assert_eq!(stats.winning.units(), 800);
    assert_eq!(stats.losing.units(), -1300);
    assert_eq!(stats.profit_factor, Some(800.0 / 1300.0));
    assert_eq!(stats.payoff, Some(800.0 / 650.0));
    assert_eq!(stats.average.unwrap().units(), -167);
    assert_eq!(stats.holding_days, Some(2.0));
    assert_eq!(stats.best.unwrap().units(), 800);
    assert_eq!(stats.worst.unwrap().units(), -1200);
    win.quantity = Quantity::new(1).unwrap();
    assert_eq!(
        calculate::gross(&win, Price::new(9_999 * 1_000_000).unwrap()).unwrap(),
        Amount::ZERO
    );
}

#[test]
fn carried_positions_release_opening_pnl_and_exclude_fees_already_paid() {
    let mut records = sample(&(0..10).map(|i| 10_000 + i * 1000).collect::<Vec<_>>());
    let mut trade = execution(&records, 1, Some(3));
    trade.exit.as_mut().unwrap().fee = Amount::new(200).unwrap();
    records.trades = vec![trade];
    let view = read(&records, PortfolioPeriod::Week);
    assert_eq!(
        movement_values(&view),
        [100900, 2000, -1000, 0, -200, 101700]
    );
    assert_eq!(
        view.movements[4].entries[0].kind,
        PortfolioContributionKind::ExitFee
    );
    records.trades[0].exit = Some(PortfolioExit {
        at_ms: records.observations[2].at,
        price: records.observations[2].prices["BTC-PERP"],
        fee: Amount::new(200).unwrap(),
    });
    let boundary = read(&records, PortfolioPeriod::Week);
    assert_eq!(&movement_values(&boundary)[1..5], [0, 0, 0, 0]);
    assert_eq!(boundary.stats.count, 0);
    records.trades[0] = execution(&records, 3, None);
    assert_eq!(
        movement_values(&read(&records, PortfolioPeriod::Week)),
        [100000, 0, 6000, 0, -100, 105900]
    );
}

#[test]
fn adjacent_windows_share_balances_but_not_exits_and_drawdown_uses_each_windows_peak() {
    let mut records = sample(&[
        10000, 11000, 9000, 12000, 11000, 10000, 9500, 10000, 9000, 12000, 10000, 13000, 15000,
        12000, 11000,
    ]);
    let first = execution(&records, 1, Some(7));
    let mut second = execution(&records, 6, Some(8));
    second.id = "trade-2".into();
    second.side = PortfolioSide::Short;
    second.entry_fee = Amount::ZERO;
    second.exit.as_mut().unwrap().fee = Amount::ZERO;
    records.trades = vec![first, second];
    let current = read(&records, PortfolioPeriod::Week);
    let prior = current.previous.unwrap();
    assert_eq!(prior.last().unwrap().at_ms, current.curve[0].at_ms);
    assert_eq!(prior.last().unwrap().equity, current.curve[0].equity);
    assert_eq!(prior.last().unwrap().equity.units(), 98300);
    assert_eq!(prior.last().unwrap().unrealized.units(), -500);
    assert_eq!(prior[3].equity.units(), 100900);
    assert_eq!(prior[3].drawdown_pct, 0.0);
    assert!((prior.last().unwrap().drawdown_pct - (-2600.0 / 100900.0) * 100.0).abs() < 1e-10);
    assert_eq!(current.curve[0].drawdown_pct, 0.0);
    assert_eq!(prior[0].realized, Amount::ZERO);
    assert_eq!(current.curve[0].realized, Amount::ZERO);
    assert_eq!(prior.last().unwrap().realized.units(), -1200);
    assert_eq!(current.stats.realized.units(), 500);
    assert_eq!(current.current.unwrap().equity.units(), 99300);
    assert_eq!(
        current.assets[0].change_pct,
        Some((500.0 + 1200.0) / 1200.0 * 100.0)
    );
}

#[test]
fn asset_curves_reconcile_each_day_and_hedges_preserve_both_notional_legs() {
    for period in PortfolioPeriod::ALL {
        let view = read(&fixture(), *period);
        for (i, point) in view.curve.iter().enumerate() {
            assert_eq!(
                Amount::sum(view.assets.iter().map(|a| a.values[i])).unwrap(),
                point.realized
            );
        }
    }
    let mut records = sample(&[12345, 12345, 12345]);
    let long = execution(&records, 1, None);
    let mut short = long.clone();
    short.id = "short".into();
    short.side = PortfolioSide::Short;
    records.trades = vec![long, short];
    let view = read(&records, PortfolioPeriod::All);
    assert_eq!(view.exposure.long.units(), 12345);
    assert_eq!(view.exposure.short.units(), 12345);
    assert_eq!(view.exposure.net, Amount::ZERO);
    assert_eq!(view.exposure.gross.units(), 24690);
    assert_eq!(view.exposure.assets[0].share_pct, 100.0);
    let pair = &view.exposure.pairs[0];
    assert_eq!(pair.long.units(), 12345);
    assert_eq!(pair.short.units(), 12345);
    assert_eq!(pair.gross.units(), 24690);
    assert_eq!(pair.net, Amount::ZERO);
    assert_eq!(pair.share_pct, 100.0);
    assert_eq!(view.current.unwrap().equity.units(), 99800);
    records.trades.clear();
    let flat = read(&records, PortfolioPeriod::All);
    assert_eq!(movement_values(&flat), [100000, 0, 0, 0, 0, 100000]);
    assert_eq!(flat.exposure.assets[0].share_pct, 0.0);
    assert!(flat.exposure.pairs.is_empty());
    assert!(
        flat.insights.fees_to_gains_pct.is_none() && flat.insights.unrealized_share_pct.is_none()
    );
}

#[test]
fn pair_exposure_aggregates_open_legs_and_ignores_history_filters() {
    let mut records = sample(&[10_000; 32]);
    for point in &mut records.observations {
        point
            .prices
            .insert("ETH-PERP".into(), Price::new(5_000 * 1_000_000).unwrap());
        point
            .prices
            .insert("SOL-PERP".into(), Price::new(2_000 * 1_000_000).unwrap());
    }
    let first = execution(&records, 1, None);
    let mut second = first.clone();
    second.id = "btc-second".into();
    second.quantity = Quantity::new(2_000_000).unwrap();
    let mut short = first.clone();
    short.id = "eth-short".into();
    short.asset = "ETH".into();
    short.instrument = InstrumentId::of("ETH", "USDC", InstrumentKind::Perpetual).unwrap();
    short.side = PortfolioSide::Short;
    let mut closed = execution(&records, 1, Some(2));
    closed.id = "closed".into();
    records.trades = vec![short, second, closed, first];
    let view = read(&records, PortfolioPeriod::All);
    let pairs = &view.exposure.pairs;
    assert_eq!(pairs.len(), 2);
    assert_eq!(pairs[0].instrument.as_str(), "BTC-PERP");
    assert_eq!(pairs[1].instrument.as_str(), "ETH-PERP");
    assert_eq!(pairs[0].long.units(), 30_000);
    assert_eq!(pairs[0].short, Amount::ZERO);
    assert_eq!(pairs[0].net.units(), 30_000);
    assert_eq!(pairs[1].long, Amount::ZERO);
    assert_eq!(pairs[1].short.units(), 5_000);
    assert_eq!(pairs[1].net.units(), -5_000);
    assert_eq!(
        Amount::sum(pairs.iter().map(|p| p.gross)).unwrap(),
        view.exposure.gross
    );
    assert_eq!(
        Amount::sum(pairs.iter().map(|p| p.net)).unwrap(),
        view.exposure.net
    );
    assert!((pairs.iter().map(|p| p.share_pct).sum::<f64>() - 100.0).abs() < 1e-10);
    for period in PortfolioPeriod::ALL {
        let filtered = calculate(
            &records,
            &PortfolioQuery {
                period: *period,
                search: "unmatched".into(),
                side: Some(PortfolioSide::Short),
                outcome: PortfolioOutcome::Losses,
            },
            Timestamp::from_unix_ms(2_000_000_000_000),
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(&filtered.exposure).unwrap(),
            serde_json::to_value(&view.exposure).unwrap()
        );
    }
    // A tiny positive position may round to zero cents. It must not create an empty pair.
    records.trades.truncate(1);
    records.trades[0].quantity = Quantity::new(1).unwrap();
    assert!(
        read(&records, PortfolioPeriod::All)
            .exposure
            .pairs
            .is_empty()
    );
}

#[tokio::test]
async fn midnight_reconstruction_matches_continuous_reads_and_cold_restart() {
    let mock = MockPortfolio::default();
    let owner = AccountId::new();
    let midnight = Timestamp::from_unix_ms(NOW.unix_ms().div_euclid(DAY) * DAY);
    let before = mock
        .records(owner, Timestamp::from_unix_ms(midnight.unix_ms() - 5000))
        .await
        .unwrap();
    let after = mock.records(owner, midnight).await.unwrap();
    assert_eq!(after.observations.len(), 61);
    assert!(
        after
            .trades
            .iter()
            .any(|t| t.entry_at == midnight && !before.trades.iter().any(|old| old.id == t.id))
    );
    let cold = MockPortfolio::default()
        .records(owner, midnight)
        .await
        .unwrap();
    assert_eq!(
        serde_json::to_value(read(&after, PortfolioPeriod::All)).unwrap(),
        serde_json::to_value(read(&cold, PortfolioPeriod::All)).unwrap()
    );
    let young = mock
        .records(
            owner,
            Timestamp::from_unix_ms(crate::mock::market::LISTED_AT_SECONDS * 1000 + 10 * DAY),
        )
        .await
        .unwrap();
    assert_eq!(young.observations.len(), 11);
    assert!(read(&young, PortfolioPeriod::Week).previous.is_none());
}

#[test]
fn asset_membership_counts_closes_and_round_trips_are_not_flat() {
    let mut records = sample(&[10000, 10000, 11000, 10000, 10000]);
    for i in 0..10 {
        let asset = format!("ASSET{i}");
        let id = InstrumentId::of(&asset, "USDC", InstrumentKind::Perpetual).unwrap();
        for point in &mut records.observations {
            point
                .prices
                .insert(id.to_string(), Price::new(10000 * 1_000_000).unwrap());
        }
        for n in 0..(if i == 9 { 1 } else { i }) {
            let mut trade = execution(&records, 1, Some(2));
            trade.id = format!("asset{i}-{n}");
            trade.asset = asset.clone();
            trade.instrument = id.clone();
            records.trades.push(trade);
        }
    }
    let view = read(&records, PortfolioPeriod::All);
    assert_eq!(view.visible_assets.len(), 8);
    assert_eq!(view.visible_assets[0], "ASSET8");
    assert!(!view.visible_assets.contains(&"ASSET0".into()));
    assert!(!view.visible_assets.contains(&"ASSET9".into()));
    records.trades.clear();
    let mut first = execution(&records, 1, Some(2));
    first.entry_fee = Amount::ZERO;
    first.exit.as_mut().unwrap().fee = Amount::ZERO;
    let mut second = execution(&records, 2, Some(3));
    second.id = "second".into();
    second.entry_fee = Amount::ZERO;
    second.exit.as_mut().unwrap().fee = Amount::ZERO;
    records.trades = vec![first, second];
    let view = read(&records, PortfolioPeriod::All);
    let btc = view.assets.iter().find(|a| a.asset == "BTC").unwrap();
    assert_eq!(
        btc.values.iter().map(|v| v.units()).collect::<Vec<_>>(),
        [0, 0, 1000, 0, 0]
    );
    assert!(!btc.flat);
    assert_eq!(btc.stats.realized, Amount::ZERO);
}

#[test]
fn observation_limits_and_extreme_timestamps_are_rejected_without_panics() {
    let mut records = sample(&[100, 100, 100]);
    records.observations[1].at = Timestamp::from_unix_ms(i64::MIN);
    assert!(calculate(&records, &PortfolioQuery::default(), NOW).is_err());
    let mut records = sample(&vec![100; MAX_OBSERVATIONS + 1]);
    assert!(
        calculate(
            &records,
            &PortfolioQuery::default(),
            Timestamp::from_unix_ms(i64::MAX)
        )
        .is_err()
    );
    records = sample(&[100, 100]);
    records.observations[0]
        .prices
        .insert("spot".into(), Price::new(1).unwrap());
    records.observations[1].prices = records.observations[0].prices.clone();
    assert!(calculate(&records, &PortfolioQuery::default(), NOW).is_err());
}
