//! The archived scenario against figures calculated independently of this code, before it existed.

use dexera_api::{
    clock::Timestamp,
    market::DataSource,
    portfolio::{
        PortfolioMovementKind, PortfolioOutcome, PortfolioPeriod, PortfolioQuery, PortfolioSide,
        PortfolioSnapshot, amount::PortfolioAmount, snapshot,
    },
};
use serde_json::Value;

mod reference;

fn scenario() -> reference::Scenario {
    serde_json::from_str(include_str!("fixtures/portfolio-v1.json")).unwrap()
}

fn read(query: &PortfolioQuery) -> PortfolioSnapshot {
    let wallet = scenario().wallet().unwrap();
    let now = Timestamp::from_unix_ms(1_800_000_000_000);
    snapshot(&[&wallet], DataSource::Hyperliquid, query, now).unwrap()
}

fn close(actual: Option<f64>, expected: &Value) {
    let (actual, expected) = (actual.unwrap(), expected.as_f64().unwrap());
    assert!((actual - expected).abs() < 1e-9, "{actual} != {expected}");
}

#[test]
fn every_period_agrees_with_the_reference() {
    let expected: Value =
        serde_json::from_str(include_str!("fixtures/portfolio-expected.json")).unwrap();
    for period in PortfolioPeriod::ALL {
        let view = read(&PortfolioQuery {
            period: *period,
            ..Default::default()
        });
        let golden = &expected[period.as_str()];
        let stats = view.stats.as_ref().unwrap();
        for (value, key) in [
            (Some(stats.realized), "realizedCents"),
            (stats.average, "averageCents"),
            (stats.best, "bestCents"),
            (stats.worst, "worstCents"),
        ] {
            assert_eq!(value.unwrap().units(), golden["stats"][key], "{key}");
        }
        close(stats.holding_days, &golden["stats"]["holdingDays"]);
        close(stats.profit_factor, &golden["stats"]["profitFactor"]);
        close(stats.payoff, &golden["stats"]["payoff"]);
        assert_eq!((stats.wins, stats.losses), {
            let count = |key: &str| u32::try_from(golden[key].as_u64().unwrap()).unwrap();
            (count("wins"), count("losses"))
        });
        close(view.max_drawdown_pct, &golden["maxDrawdownPct"]);
        close(view.equity_change_pct, &golden["changes"]["equity"]);
        let curve = golden["curve"].as_array().unwrap();
        assert_eq!(view.curve.len(), curve.len());
        let cents = |point: &Value, key: &str| point[key].as_i64().unwrap();
        for (point, expected) in view.curve.iter().zip(curve) {
            assert_eq!(point.equity.units(), expected["equityCents"]);
            // Realized as it is paid, as in the movements: an open trade's entry fee counts already.
            assert_eq!(
                point.realized.unwrap().units(),
                cents(expected, "cashCents") - cents(&curve[0], "cashCents")
            );
            assert_eq!(
                point.pnl.units(),
                cents(expected, "equityCents") - cents(&curve[0], "equityCents")
            );
            close(point.drawdown_pct, &expected["drawdownPct"]);
        }
        for (kind, key) in [
            (PortfolioMovementKind::Start, "start"),
            (PortfolioMovementKind::Gains, "gains"),
            (PortfolioMovementKind::Losses, "losses"),
            (PortfolioMovementKind::Fees, "fees"),
            // The venue does not tell open P&L apart from the rest.
            (PortfolioMovementKind::Other, "unrealized"),
            (PortfolioMovementKind::End, "end"),
        ] {
            let movement = view.movements.iter().find(|moved| moved.kind == kind);
            let movement = movement.unwrap();
            let movements = golden["movements"].as_array().unwrap();
            let expected = movements.iter().find(|moved| moved["key"] == key).unwrap();
            assert_eq!(movement.value.units(), expected["value"], "{key}");
            assert_eq!(
                PortfolioAmount::sum(movement.entries.iter().map(|entry| entry.value)).unwrap(),
                movement.value
            );
        }
        for (value, key) in [
            (view.exposure.long, "longCents"),
            (view.exposure.short, "shortCents"),
            (view.exposure.gross, "grossCents"),
            (view.exposure.net, "netCents"),
        ] {
            assert_eq!(value.units(), golden["exposure"][key]);
        }
        for series in &view.assets {
            let assets = golden["assets"].as_array().unwrap();
            let expected = assets.iter().find(|item| item["asset"] == series.asset);
            let values: Vec<_> = series.values.iter().map(|value| value.units()).collect();
            assert_eq!(expected.unwrap()["values"], serde_json::json!(values));
        }
    }
}

#[test]
fn filters_compose_without_changing_totals_or_assets() {
    let query = PortfolioQuery {
        offset: 0,
        at_trade: None,
        period: PortfolioPeriod::All,
        search: " btc ".into(),
        side: Some(PortfolioSide::Short),
        outcome: PortfolioOutcome::Losses,
        wallet: None,
    };
    let filtered = read(&query);
    let all = read(&PortfolioQuery {
        period: PortfolioPeriod::All,
        ..Default::default()
    });
    let json = |view: &PortfolioSnapshot| {
        (
            serde_json::to_value(&view.stats).unwrap(),
            serde_json::to_value(&view.assets).unwrap(),
        )
    };
    assert_eq!(json(&filtered), json(&all));
    assert!(!filtered.filtered_ids.is_empty());
    let mut net = Vec::new();
    for trade in &filtered.trades {
        if filtered.filtered_ids.contains(&trade.id) {
            assert_eq!((&*trade.asset, trade.side), ("BTC", PortfolioSide::Short));
            net.extend(trade.net_pnl);
        }
    }
    assert!(net.iter().all(|net| net.units() < 0));
    assert_eq!(filtered.filtered_net, PortfolioAmount::sum(net).unwrap());
}
