use super::{amount::PortfolioAmount as Amount, *};
use crate::{
    clock::DAY as DAY_LENGTH,
    store::WalletId,
    wallets::{
        WalletName,
        ledger::{Fill, Flow, Funding, Holdings, Ledger, Point, Position, Product},
        market::Market,
        ownership::testing::TestWallet,
        store::WalletRecord,
        units::Fixed,
    },
};

const NOW: i64 = 1_800_000_000_000;
const DAY: i64 = DAY_LENGTH.as_millis() as i64;

fn at(ms: i64) -> Timestamp {
    Timestamp::from_unix_ms(ms)
}

fn usd(text: &str) -> Fixed {
    Fixed::parse(text).unwrap()
}

/// A wallet observed daily for as many days as `equity` has values, the last now.
fn wallet(equity: &[(&str, &str)]) -> StoredLedger {
    let last = equity.len() as i64 - 1;
    let points: Vec<Point> = equity
        .iter()
        .zip(0..)
        .map(|((equity, pnl), day)| Point {
            at: at(NOW - (last - day) * DAY),
            equity: usd(equity),
            pnl: usd(pnl),
        })
        .collect();
    let holdings = Holdings {
        at: at(NOW),
        positions: Vec::new(),
        balances: Vec::new(),
        vaults: Some(Fixed::ZERO),
        sub_accounts: Some(0),
    };
    StoredLedger {
        wallet: WalletRecord {
            id: WalletId::new(),
            address: TestWallet::named("ada").address(),
            name: WalletName::try_from("Main".to_owned()).unwrap(),
            linked_at: at(NOW),
            verified_at: at(NOW),
        },
        revision: 1,
        ledger: Some(Ledger::open(&points, holdings)),
    }
}

fn ledger(stored: &mut StoredLedger) -> &mut Ledger {
    stored.ledger.as_mut().unwrap()
}

/// Everything was read.
fn read_all(stored: &mut StoredLedger) {
    let ledger = ledger(stored);
    let target = ledger.target();
    for stream in [&mut ledger.fills, &mut ledger.funding, &mut ledger.flows] {
        stream.next = target;
    }
    ledger.finish();
}

fn fill(ms: i64, size: &str, price: &str, start: &str, gross: &str, fee: &str) -> Fill {
    Fill {
        at: at(ms),
        product: Product::Perpetual,
        market: Market::named("BTC-PERP"),
        size: usd(size),
        price: usd(price),
        start: usd(start),
        gross: Some(usd(gross)),
        fee: Some(usd(fee)),
        liquidated: false,
    }
}

/// 1000, then a round trip that nets 97.50, then a deposit of 500.
fn traded() -> StoredLedger {
    let mut stored = wallet(&[
        ("1000", "0"),
        ("1010", "10"),
        ("1097.5", "97.5"),
        ("1597.5", "97.5"),
    ]);
    let book = ledger(&mut stored);
    book.fill(&fill(NOW - 3 * DAY + 5, "1", "100", "0", "0", "1"))
        .unwrap();
    book.fill(&fill(NOW - 2 * DAY + 5, "-1", "200", "1", "100", "1"))
        .unwrap();
    book.funding(&Funding {
        at: at(NOW - 2 * DAY + 1),
        market: Market::named("BTC-PERP"),
        amount: usd("-0.5"),
    })
    .unwrap();
    book.flow(&Flow {
        at: at(NOW - 5),
        amount: Some(usd("500")),
    })
    .unwrap();
    read_all(&mut stored);
    stored
}

fn view(stored: &[&StoredLedger], period: PortfolioPeriod) -> PortfolioSnapshot {
    let query = PortfolioQuery {
        period,
        ..Default::default()
    };
    snapshot(stored, DataSource::Hyperliquid, &query, at(NOW)).unwrap()
}

fn text(amount: Option<Amount>) -> Option<String> {
    amount.map(Amount::decimal)
}

fn moved(view: &PortfolioSnapshot) -> Vec<(&'static str, String)> {
    view.movements
        .iter()
        .map(|movement| (movement.kind.as_str(), movement.value.decimal()))
        .collect()
}

#[test]
fn deposits_are_not_profit_and_the_bridge_adds_up() {
    let stored = traded();
    let view = view(&[&stored], PortfolioPeriod::All);
    let last = view.curve.last().unwrap();
    assert_eq!(last.equity.decimal(), "1597.50");
    assert_eq!(text(Some(last.pnl)), Some("97.50".into()));
    assert_eq!(text(last.realized), Some("97.50".into()));
    let own = &view.wallets;
    assert!(own.covered);
    assert_eq!(text(own.transfers), Some("500.00".into()));
    assert_eq!(text(own.difference), Some("0.00".into()));
    assert_eq!(
        moved(&view),
        [
            ("start", "1000.00".into()),
            ("transfers", "500.00".into()),
            ("gains", "100.00".into()),
            ("losses", "0.00".into()),
            ("funding", "-0.50".into()),
            ("fees", "-2.00".into()),
            ("other", "0.00".into()),
            ("end", "1597.50".into()),
        ]
    );
    for pair in view.movements.windows(2).take(6) {
        assert_eq!(pair[0].to, pair[1].from);
    }
    // A percentage of equity, or a drawdown, would call the deposit a gain.
    assert_eq!(view.equity_change_pct, None);
    assert_eq!(view.max_drawdown_pct, None);
    assert!(view.curve.iter().all(|point| point.drawdown_pct.is_none()));
    let stats = view.stats.unwrap();
    assert_eq!((stats.count, stats.wins), (1, 1));
    assert_eq!(stats.realized.decimal(), "97.50");
    let [trade] = &view.trades[..] else { panic!() };
    assert_eq!(text(trade.net_pnl), Some("97.50".into()));
    assert_eq!(text(trade.funding), Some("-0.50".into()));
    assert_eq!(trade.asset, "BTC");
}

#[test]
fn without_transfers_drawdown_and_percentages_are_shown() {
    let mut stored = wallet(&[("1000", "0"), ("1200", "200"), ("900", "-100")]);
    read_all(&mut stored);
    let view = view(&[&stored], PortfolioPeriod::All);
    assert_eq!(view.max_drawdown_pct, Some(-25.0));
    assert_eq!(view.equity_change_pct, Some(-10.0));
    // No fill explains it, so it is open P&L and the rest.
    assert_eq!(
        view.movements[view.movements.len() - 2].value.decimal(),
        "-100.00"
    );
}

#[test]
fn what_was_not_read_is_absent_and_never_zero() {
    let mut half = traded();
    ledger(&mut half).fills.from = at(NOW - 2 * DAY);
    let shown = view(&[&half], PortfolioPeriod::All);
    let own = &shown.wallets;
    assert!(!own.covered);
    assert_eq!(own.transfers, None);
    assert_eq!(own.difference, None);
    assert!(shown.stats.is_none() && shown.assets.is_empty());
    assert!(shown.curve.iter().all(|point| point.realized.is_none()));
    // The venue's own figures are still there.
    assert_eq!(
        text(Some(shown.curve.last().unwrap().pnl)),
        Some("97.50".into())
    );
    assert_eq!(
        moved(&shown),
        [
            ("start", "1000.00".into()),
            ("other", "597.50".into()),
            ("end", "1597.50".into())
        ]
    );

    let mut reading = traded();
    ledger(&mut reading).funding.next = at(NOW - DAY);
    let shown = view(&[&reading], PortfolioPeriod::All);
    assert!(shown.stats.is_none());
    assert_eq!(shown.wallets.position_differences, None);
}

#[test]
fn a_fee_without_a_dollar_value_makes_the_totals_unknown_and_keeps_the_transfers() {
    let mut stored = wallet(&[("1000", "0"), ("1500", "0")]);
    let mut odd = fill(NOW - 9, "1", "100", "0", "0", "0");
    odd.fee = None;
    ledger(&mut stored).fill(&odd).unwrap();
    ledger(&mut stored)
        .flow(&Flow {
            at: at(NOW - 8),
            amount: Some(usd("500")),
        })
        .unwrap();
    read_all(&mut stored);
    let shown = view(&[&stored], PortfolioPeriod::All);
    assert_eq!(shown.curve.last().unwrap().realized, None);
    assert!(!shown.wallets.covered);
    assert_eq!(
        moved(&shown),
        [
            ("start", "1000.00".into()),
            ("transfers", "500.00".into()),
            ("other", "0.00".into()),
            ("end", "1500.00".into())
        ]
    );
}

#[test]
fn a_partial_trade_is_listed_without_a_result_and_counts_in_no_statistic() {
    let mut stored = traded();
    let book = ledger(&mut stored);
    book.fill(&{
        let mut late = fill(NOW - 9, "-2", "50", "2", "30", "1");
        late.market = Market::named("ETH-PERP");
        late
    })
    .unwrap();
    let shown = view(&[&stored], PortfolioPeriod::All);
    assert_eq!(shown.wallets.partial_trades, 1);
    assert_eq!(shown.stats.as_ref().unwrap().count, 1);
    let partial = shown
        .trades
        .iter()
        .find(|trade| trade.asset == "ETH")
        .unwrap();
    assert_eq!(partial.opened_at_ms, None);
    assert_eq!(partial.entry_price, None);
    assert_eq!((partial.net_pnl, partial.gross_pnl), (None, None));
    assert_eq!((partial.fees, partial.funding), (None, None));
    assert_eq!(shown.filtered_net.decimal(), "97.50");
}

#[test]
fn a_difference_with_the_venue_is_said() {
    let mut stored = traded();
    let book = ledger(&mut stored);
    book.flow(&Flow {
        at: at(NOW - 4),
        amount: Some(usd("25")),
    })
    .unwrap();
    let shown = view(&[&stored], PortfolioPeriod::All);
    assert_eq!(text(shown.wallets.difference), Some("-25.00".into()));
}

#[test]
fn several_wallets_meet_on_the_days_all_were_observed() {
    let (a, b) = (traded(), {
        let mut b = wallet(&[("100", "0"), ("90", "-10")]);
        read_all(&mut b);
        b
    });
    let both = view(&[&a, &b], PortfolioPeriod::All);
    assert_eq!(both.curve.len(), 2);
    let last = both.curve.last().unwrap();
    assert_eq!(last.equity.decimal(), "1687.50");
    // The common equity curve and the lifetime trade history have separate start dates.
    assert_eq!(text(Some(last.pnl)), Some("-10.00".into()));
    assert_eq!(text(both.wallets.transfers), Some("500.00".into()));
    assert_eq!(both.stats.unwrap().count, 1);

    // A wallet the venue never saw takes no day away.
    let mut unused = wallet(&[("0", "0")]);
    read_all(&mut unused);
    let with_unused = view(&[&a, &unused], PortfolioPeriod::All);
    assert_eq!(with_unused.curve.len(), 4);
    assert!(with_unused.wallets.covered);

    // One that was not read at all is in no figure, and that is said.
    let mut unread = wallet(&[("5", "0")]);
    unread.ledger = None;
    let own = view(&[&a, &unread], PortfolioPeriod::All).wallets;
    assert_eq!((own.included, own.unread), (1, 1));
}

#[test]
fn a_shorter_period_starts_at_its_own_day_and_leaves_earlier_events_out() {
    let mut days = vec![("1000", "0"); 11];
    days[10] = ("1001", "1");
    let mut stored = wallet(&days);
    let book = ledger(&mut stored);
    book.fill(&fill(NOW - 9 * DAY + 5, "1", "100", "0", "0", "1"))
        .unwrap();
    book.fill(&fill(NOW - 8 * DAY + 5, "-1", "90", "1", "-10", "1"))
        .unwrap();
    book.fills.from = at(NOW - 8 * DAY);
    read_all(&mut stored);
    let week = view(&[&stored], PortfolioPeriod::Week);
    assert_eq!(week.curve.len(), 8);
    assert_eq!(
        text(week.curve.last().unwrap().realized),
        Some("0.00".into())
    );
    assert_eq!(week.stats.as_ref().unwrap().count, 0);
    assert!(week.wallets.covered);
    assert!(!view(&[&stored], PortfolioPeriod::All).wallets.covered);
}

#[test]
fn filters_touch_only_the_list() {
    let stored = traded();
    let all = view(&[&stored], PortfolioPeriod::All);
    let query = PortfolioQuery {
        period: PortfolioPeriod::All,
        outcome: PortfolioOutcome::Losses,
        ..Default::default()
    };
    let losses = snapshot(&[&stored], DataSource::Hyperliquid, &query, at(NOW)).unwrap();
    assert!(losses.filtered_ids.is_empty());
    assert_eq!(losses.closed_ids, all.closed_ids);
    assert_eq!(losses.filtered_net, Amount::ZERO);
    assert_eq!(
        serde_json::to_value(&losses.stats).unwrap(),
        serde_json::to_value(&all.stats).unwrap()
    );
}

#[test]
fn positions_are_the_venues_and_a_difference_from_the_fills_is_said() {
    let mut stored = wallet(&[("1000", "0"), ("1000", "0")]);
    let book = ledger(&mut stored);
    book.fill(&fill(NOW - 9, "2", "100", "0", "0", "1"))
        .unwrap();
    book.holdings.positions.push(Position {
        market: Market::named("BTC-PERP"),
        size: usd("3"),
        entry_price: Some(usd("100")),
        value: usd("330"),
        unrealized: usd("30"),
    });
    read_all(&mut stored);
    let shown = view(&[&stored], PortfolioPeriod::All);
    let [position] = &shown.positions[..] else {
        panic!()
    };
    assert_eq!(position.mark_price.decimal(), "110.00000000");
    assert_eq!(position.quantity.decimal(), "3.000000");
    assert_eq!(shown.exposure.gross.decimal(), "330.00");
    assert_eq!(shown.wallets.position_differences, Some(1));
}

#[test]
fn nothing_connected_is_nothing_rather_than_zero() {
    let shown = view(&[], PortfolioPeriod::All);
    assert!(shown.curve.is_empty() && shown.movements.is_empty());
    assert!(shown.stats.is_none() && shown.max_drawdown_pct.is_none());
    assert_eq!(shown.wallets.trades_from_ms, None);
    assert!(!shown.wallets.covered);
    // Two unread wallets are said, and still nothing is made up.
    let mut unread = wallet(&[("5", "0")]);
    unread.ledger = None;
    let shown = view(&[&unread, &unread], PortfolioPeriod::All);
    assert_eq!((shown.wallets.included, shown.wallets.unread), (0, 2));
    assert_eq!(shown.wallets.difference, None);
}

#[test]
fn schemas_hold_the_limits_the_code_keeps() {
    let document = serde_json::to_value(crate::openapi()).unwrap();
    let max = |schema: &str, field: &str, limit: &str| {
        let schema = &document["components"]["schemas"][schema];
        schema["properties"][field][limit].as_u64().unwrap() as usize
    };
    for (schema, field, limit) in [
        ("PortfolioSnapshot", "curve", MAX_OBSERVATIONS),
        ("PortfolioSnapshot", "trades", 2 * MAX_LISTED),
        ("PortfolioSnapshot", "closed_ids", MAX_LISTED),
        ("PortfolioSnapshot", "filtered_ids", MAX_LISTED),
        ("PortfolioSnapshot", "assets", MAX_ASSETS),
        (
            "PortfolioSnapshot",
            "positions",
            crate::wallets::ledger::MAX_POSITIONS,
        ),
        (
            "PortfolioSnapshot",
            "movements",
            PortfolioMovementKind::ALL.len(),
        ),
        (
            "PortfolioExposure",
            "pairs",
            crate::wallets::ledger::MAX_POSITIONS,
        ),
        ("PortfolioMovement", "entries", movements::MAX_ENTRIES + 1),
        (
            "PortfolioWallets",
            "balances",
            crate::wallets::ledger::MAX_BALANCES,
        ),
        ("PortfolioAssetSeries", "values", MAX_OBSERVATIONS),
        (
            "WalletList",
            "wallets",
            crate::wallets::MAX_WALLETS as usize,
        ),
    ] {
        assert_eq!(max(schema, field, "maxItems"), limit, "{schema}.{field}");
    }
}

#[test]
fn all_lists_and_counts_closes_before_the_equity_curve_and_pages_them() {
    let mut stored = wallet(&[("1000", "0"), ("1000", "0")]);
    let book = ledger(&mut stored);
    let first = NOW - 185 * DAY;
    for i in 0..529 {
        book.fill(&fill(first + i * 2, "1", "10", "0", "0", "0"))
            .unwrap();
        book.fill(&fill(first + i * 2 + 1, "-1", "11", "1", "1", "0"))
            .unwrap();
    }
    read_all(&mut stored);
    let all = view(&[&stored], PortfolioPeriod::All);
    assert_eq!(all.stats.unwrap().count, 529);
    assert_eq!(all.closed_count, 529);
    assert_eq!(all.filtered_ids.len(), MAX_LISTED);
    assert_eq!(all.curve.len(), 2);
    assert_eq!(all.curve[0].equity.decimal(), "1000.00");
    assert_eq!(all.filtered_net.decimal(), "529.00");
    let query = PortfolioQuery {
        period: PortfolioPeriod::All,
        offset: MAX_LISTED as u32,
        ..Default::default()
    };
    let next = snapshot(&[&stored], DataSource::Hyperliquid, &query, at(NOW)).unwrap();
    assert_eq!(next.filtered_ids.len(), 29);
    assert!(
        next.filtered_ids
            .iter()
            .all(|id| !all.filtered_ids.contains(id))
    );
    assert_eq!(next.matching_count, 529);
    let target = next
        .trades
        .iter()
        .find(|t| next.filtered_ids.contains(&t.id))
        .unwrap();
    let anchored = PortfolioQuery {
        period: PortfolioPeriod::All,
        wallet: Some(target.replay_ref.wallet),
        at_trade: Some(target.replay_ref.number),
        ..Default::default()
    };
    let located = snapshot(&[&stored], DataSource::Hyperliquid, &anchored, at(NOW)).unwrap();
    assert_eq!(located.filtered_ids, next.filtered_ids);
    assert_eq!(located.matching_count, 529);
    assert_eq!(view(&[&stored], PortfolioPeriod::Month).closed_count, 0);
}

#[test]
fn closed_trades_are_available_without_equity_observations() {
    let mut stored = wallet(&[]);
    let book = ledger(&mut stored);
    book.fill(&fill(NOW - DAY, "1", "10", "0", "0", "0"))
        .unwrap();
    book.fill(&fill(NOW - 1, "-1", "11", "1", "1", "0"))
        .unwrap();
    read_all(&mut stored);
    let shown = view(&[&stored], PortfolioPeriod::All);
    assert!(shown.curve.is_empty() && shown.movements.is_empty());
    assert_eq!(shown.closed_count, 1);
    assert_eq!(shown.stats.unwrap().count, 1);
}
