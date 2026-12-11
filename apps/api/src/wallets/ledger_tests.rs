//! Accounting, over events made here.

use std::sync::{Arc, Mutex, atomic::Ordering};

use serde_json::{Value, json};

use super::{
    ledger::*,
    market::Market,
    ownership::testing::TestWallet,
    sync,
    units::{Fixed, Unreadable},
    venue::{HyperliquidWallets, VenueError, VenueTransport, WEIGHT_PER_MINUTE, WalletVenue},
};
use crate::{
    clock::{Clock, Timestamp},
    mock::venue::MockVenue,
};

const NOW: i64 = 1_800_000_000_000;
const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;

fn at(ms: i64) -> Timestamp {
    Timestamp::from_unix_ms(ms)
}

fn usd(text: &str) -> Fixed {
    Fixed::parse(text).unwrap()
}

fn holdings(now: i64) -> Holdings {
    Holdings {
        at: at(now),
        positions: Vec::new(),
        balances: Vec::new(),
        vaults: None,
        sub_accounts: None,
    }
}

fn point(ms: i64, equity: &str, pnl: &str) -> Point {
    Point {
        at: at(ms),
        equity: usd(equity),
        pnl: usd(pnl),
    }
}

/// Opens at NOW - 3 days, with one observation a day since.
fn ledger() -> Ledger {
    let points: Vec<Point> = (0..=3)
        .rev()
        .map(|days| point(NOW - days * DAY, "1000", "0"))
        .collect();
    Ledger::open(&points, holdings(NOW))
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

#[test]
fn partial_closes_belong_to_one_trade_and_a_reversal_to_two() {
    let mut ledger = ledger();
    let t = NOW - DAY;
    for event in [
        fill(t, "2", "100", "0", "0", "0.2"),
        fill(t + 1, "2", "110", "2", "0", "0.22"),
        // Closes one of four, then three and opens two short.
        fill(t + 2, "-1", "125", "4", "20", "0.125"),
        fill(t + 3, "-5", "115", "3", "30", "0.5"),
        fill(t + 4, "2", "100", "-2", "30", "-0.02"),
    ] {
        ledger.fill(&event).unwrap();
    }
    ledger
        .funding(&Funding {
            at: at(t + 2),
            market: Market::named("BTC-PERP"),
            amount: usd("-1"),
        })
        .unwrap();
    let [long, short] = &ledger.trips[..] else {
        panic!("{:?}", ledger.trips.len())
    };
    assert!(!long.short && short.short);
    assert_eq!((long.opened, long.closed), (Some(at(t)), Some(at(t + 3))));
    assert_eq!((long.entered, long.exited), (usd("4"), usd("4")));
    assert_eq!(long.entry_value, usd("420"));
    assert_eq!(long.exit_value, usd("470"));
    assert_eq!(
        long.before_exit,
        Some(ExitBasis {
            quantity: usd("3"),
            cost: usd("315"),
            gross: usd("20"),
            fees: usd("0.545")
        })
    );
    assert_eq!(
        short.before_exit,
        Some(ExitBasis {
            quantity: usd("2"),
            cost: usd("230"),
            gross: Fixed::ZERO,
            fees: usd("0.2")
        })
    );
    assert_eq!(long.gross, usd("50"));
    // 0.2 + 0.22 + 0.125 and three fifths of the reversal's.
    assert_eq!(long.fees, usd("0.845"));
    assert_eq!(long.net().unwrap(), Some(usd("48.155")));
    assert_eq!(short.fees, usd("0.18"));
    assert_eq!(short.net().unwrap(), Some(usd("29.82")));
    assert_eq!(ledger.tracked[&Market::named("BTC-PERP")].size, Fixed::ZERO);
    let sums = ledger.points[2].1.markets[&Market::named("BTC-PERP")];
    let after = ledger.points[3].1.markets[&Market::named("BTC-PERP")];
    // The first fill is at the second day's observation, so it belongs to it.
    assert_eq!(sums.fees, usd("0.2"));
    assert_eq!(after.gains, usd("80"));
    assert_eq!(after.fees, usd("0.825"));
    assert_eq!(after.funding, usd("-1"));
}

#[test]
fn reopening_after_a_trim_preserves_the_remaining_basis_before_the_final_exit() {
    let mut ledger = ledger();
    for (step, (size, price, start, gross)) in [
        ("10", "100", "0", "0"),
        ("-8", "90", "10", "-80"),
        ("3", "200", "2", "0"),
        ("-5", "175", "5", "75"),
    ]
    .into_iter()
    .enumerate()
    {
        ledger
            .fill(&fill(
                NOW - DAY + step as i64,
                size,
                price,
                start,
                gross,
                "1",
            ))
            .unwrap();
    }
    assert_eq!(
        ledger.trips[0].before_exit,
        Some(ExitBasis {
            quantity: usd("5"),
            cost: usd("800"),
            gross: usd("-80"),
            fees: usd("3")
        })
    );
}

#[test]
fn a_trade_opened_before_what_was_read_is_partial_and_has_no_result() {
    let mut ledger = ledger();
    ledger
        .fill(&fill(NOW - DAY, "-1", "120", "3", "20", "0.1"))
        .unwrap();
    ledger
        .fill(&fill(NOW - DAY + 1, "-2", "120", "2", "40", "0.2"))
        .unwrap();
    let [trip] = &ledger.trips[..] else { panic!() };
    assert_eq!(trip.opened, None);
    assert_eq!(trip.gross, usd("60"));
    assert_eq!(trip.net().unwrap(), None);
    // What it realized is still known.
    assert_eq!(
        ledger.points[2].1.markets[&Market::named("BTC-PERP")].gains,
        usd("20")
    );
}

#[test]
fn missing_fills_move_the_start_of_what_is_vouched_for() {
    let mut ledger = ledger();
    let t = NOW - DAY;
    ledger.fill(&fill(t, "2", "100", "0", "0", "0")).unwrap();
    assert!(ledger.fills.from < at(t));
    // Three were held, and only two bought.
    ledger
        .fill(&fill(t + 9, "-3", "100", "3", "0", "0"))
        .unwrap();
    assert_eq!(ledger.fills.from, at(t + 9));
    assert_eq!(ledger.trips[0].opened, None);
    assert!(!ledger.trips[0].whole());
}

#[test]
fn liquidations_and_unknown_fees_are_marked() {
    let mut ledger = ledger();
    let t = NOW - DAY;
    ledger.fill(&fill(t, "1", "100", "0", "0", "0")).unwrap();
    let mut close = fill(t + 1, "-1", "50", "1", "-50", "0");
    close.liquidated = true;
    close.fee = None;
    ledger.fill(&close).unwrap();
    assert!(ledger.trips[0].liquidated);
    assert!(ledger.trips[0].unknown);
    assert_eq!(ledger.trips[0].net().unwrap(), None);
    assert!(ledger.points[3].1.markets[&Market::named("BTC-PERP")].unknown);
    assert_eq!(
        ledger.points[3].1.markets[&Market::named("BTC-PERP")].losses,
        usd("-50")
    );
}

#[test]
fn spot_results_are_summed_without_positions() {
    let mut ledger = ledger();
    let mut sell = fill(NOW - DAY, "-1", "50", "7", "5", "0.1");
    sell.product = Product::Spot;
    sell.market = Market::named("HYPE-USDC");
    ledger.fill(&sell).unwrap();
    // Balances move without fills, so a different start says nothing.
    sell.start = usd("99");
    ledger.fill(&sell).unwrap();
    assert!(ledger.tracked.is_empty() && ledger.trips.is_empty());
    assert_eq!(
        ledger.points[2].1.markets[&Market::named("HYPE-USDC")].gains,
        usd("10")
    );
}

#[test]
fn deposits_are_flows_and_never_results() {
    let mut ledger = ledger();
    for (ms, amount) in [
        (NOW - DAY + 5, Some("250")),
        (NOW - DAY + 6, Some("-40")),
        (NOW - 5, None),
    ] {
        ledger
            .flow(&Flow {
                at: at(ms),
                amount: amount.map(usd),
            })
            .unwrap();
    }
    let interval = &ledger.points[3].1;
    assert_eq!(interval.flows, usd("210"));
    assert!(interval.flows_unknown && interval.markets.is_empty());
    // Before the opening there is no interval to belong to.
    let before = at(NOW - 4 * DAY);
    ledger
        .flow(&Flow {
            at: before,
            amount: Some(usd("9")),
        })
        .unwrap();
    assert!(ledger.points[0].1.flows == Fixed::ZERO);
}

#[test]
fn observations_never_move_an_event_to_another_interval() {
    let mut ledger = ledger();
    let target = ledger.target();
    for stream in [&mut ledger.fills, &mut ledger.funding, &mut ledger.flows] {
        stream.next = target;
    }
    let later = NOW + HOUR;
    ledger
        .observe(
            &[
                point(NOW - DAY + HOUR, "1", "1"),
                point(later, "1100", "100"),
            ],
            holdings(later),
        )
        .unwrap();
    assert_eq!(ledger.points.len(), 4, "the same day's observation moved");
    assert_eq!(ledger.latest(), point(later, "1100", "100"));
    let tomorrow = NOW + DAY;
    ledger
        .observe(
            &[point(later, "1", "1"), point(tomorrow, "1200", "200")],
            holdings(tomorrow),
        )
        .unwrap();
    assert_eq!(ledger.points.len(), 5);
    assert_eq!(ledger.points[3].0, point(later, "1100", "100"));
    assert!(!ledger.caught_up());
}

#[test]
fn old_trades_and_equity_points_remain_available() {
    let mut ledger = ledger();
    for index in 0..510 {
        let t = NOW - DAY + index * 2;
        let mut open = fill(t, "1", "100", "0", "0", "0");
        let mut close = fill(t + 1, "-1", "100", "1", "0", "0");
        open.market = Market::named(format!("M{}-PERP", index % 40));
        close.market.clone_from(&open.market);
        ledger.fill(&open).unwrap();
        ledger.fill(&close).unwrap();
    }
    assert_eq!(ledger.trips.len(), 510);
    assert_eq!(ledger.trips_from, HISTORY_START);
    let markets = &ledger.points[3].1.markets;
    assert!(markets.len() <= 13 && markets.contains_key(&Market::other()));
    for day in 1..=366 {
        let now = NOW + day * DAY;
        ledger
            .observe(&[point(now, "1", "1")], holdings(now))
            .unwrap();
    }
    assert_eq!(ledger.points.len(), 370);
    let body = serde_json::to_string(&ledger).unwrap();
    assert!(body.len() < 400_000, "{}", body.len());
    assert_eq!(Ledger::from_stored(&body), Some(ledger));
    assert_eq!(Ledger::from_stored("{}"), None);
}

#[test]
fn a_size_too_large_to_count_is_refused() {
    let mut ledger = ledger();
    let mut huge = fill(NOW - DAY, "90000000000", "100", "0", "0", "0");
    assert_eq!(ledger.fill(&huge), Err(Unreadable));
    huge.size = usd("1");
    assert_eq!(ledger.fill(&huge), Ok(()));
}

struct At(Mutex<i64>);

impl Clock for At {
    fn now(&self) -> Timestamp {
        at(*self.0.lock().unwrap())
    }
}

struct Bench {
    clock: Arc<At>,
    mock: Arc<MockVenue>,
    venue: HyperliquidWallets,
}

impl Bench {
    fn new() -> Self {
        let clock = Arc::new(At(Mutex::new(NOW)));
        let mock = Arc::new(MockVenue::new(clock.clone()));
        Self {
            venue: HyperliquidWallets::new(mock.clone()),
            clock,
            mock,
        }
    }

    fn advance(&self, ms: i64) {
        *self.clock.0.lock().unwrap() += ms;
    }

    async fn step(&self, ledger: Option<Ledger>) -> Result<Ledger, VenueError> {
        // A minute later, as far as the venue's budget goes.
        self.advance(60_000);
        let address = TestWallet::named("ada").address();
        sync::step(&self.venue, ledger, &address, self.clock.now()).await
    }

    async fn read(&self, mut ledger: Option<Ledger>) -> (Ledger, usize) {
        for steps in 1..100 {
            let next = self.step(ledger.take()).await.unwrap();
            if next.complete && next.caught_up() {
                return (next, steps);
            }
            ledger = Some(next);
        }
        panic!("the first read never ends");
    }
}

/// What the venue says each interval made, against what its events add up to.
fn differences(ledger: &Ledger) -> Vec<(i64, i64)> {
    ledger
        .points
        .windows(2)
        .map(|pair| {
            let (before, (after, interval)) = (&pair[0].0, &pair[1]);
            let flows = after.equity.units()
                - before.equity.units()
                - (after.pnl.units() - before.pnl.units());
            let results: i64 = interval
                .markets
                .values()
                .map(|sums| {
                    sums.gains.units() + sums.losses.units() - sums.fees.units()
                        + sums.funding.units()
                })
                .sum();
            (flows - interval.flows.units(), results)
        })
        .collect()
}

fn reconciles(ledger: &Ledger) {
    for (index, (flows, _)) in differences(ledger).into_iter().enumerate() {
        assert_eq!(
            flows, 0,
            "the flows of interval {index} agree with the venue's"
        );
    }
    // All it earned, less what its positions still hold, is the venue's P&L.
    let results: i64 = differences(ledger).iter().map(|(_, results)| results).sum();
    let open: i64 = ledger
        .holdings
        .positions
        .iter()
        .map(|p| p.unrealized.units())
        .sum();
    assert_eq!(
        results + open,
        ledger.latest().pnl.units() - ledger.points[0].0.pnl.units()
    );
    assert_eq!(ledger.position_differences(), 0);
}

#[tokio::test]
async fn a_first_read_reconciles_with_the_venue_exactly() {
    let bench = Bench::new();
    let (ledger, steps) = bench.read(None).await;
    assert_eq!(steps, 1);
    assert_eq!(
        ledger.points[0].0.equity,
        Fixed::ZERO,
        "it opens before the first deposit"
    );
    reconciles(&ledger);
    assert!(ledger.trips.len() > 20);
    assert!(ledger.trips.iter().all(Trip::whole));
    // Every trade's result, with what open ones did so far, is every interval's.
    let trades: i64 = ledger
        .trips
        .iter()
        .chain(
            ledger
                .tracked
                .values()
                .filter_map(|tracked| tracked.trip.as_ref()),
        )
        .map(|trip| trip.net().unwrap().unwrap().units())
        .sum();
    let results: i64 = differences(&ledger)
        .iter()
        .map(|(_, results)| results)
        .sum();
    assert_eq!(trades, results);
}

#[tokio::test]
async fn pages_and_later_reads_add_every_event_once() {
    let whole = Bench::new();
    let (expected, _) = whole.read(None).await;
    // A page of 500 is full, so each stream takes as many as it needs.
    let paged = Bench::new();
    paged.mock.page.store(500, Ordering::Relaxed);
    let (ledger, _) = paged.read(None).await;
    reconciles(&ledger);
    assert_eq!(ledger.trips.len(), expected.trips.len());
    // Then day after day, from what was stored.
    let mut ledger = ledger;
    for _ in 0..40 {
        paged.advance(9 * HOUR);
        let stored = serde_json::to_string(&ledger).unwrap();
        ledger = paged.read(Ledger::from_stored(&stored)).await.0;
        reconciles(&ledger);
    }
}

#[tokio::test]
async fn an_outage_changes_nothing_and_the_next_step_goes_on() {
    let bench = Bench::new();
    bench.mock.down.store(true, Ordering::Relaxed);
    assert_eq!(bench.step(None).await.err(), Some(VenueError::Unavailable));
    bench.mock.down.store(false, Ordering::Relaxed);
    let (ledger, _) = bench.read(None).await;
    bench.advance(DAY);
    bench.mock.down.store(true, Ordering::Relaxed);
    assert!(bench.step(Some(ledger.clone())).await.is_err());
    bench.mock.down.store(false, Ordering::Relaxed);
    reconciles(&bench.read(Some(ledger)).await.0);
}

#[tokio::test]
async fn a_wallet_without_history_is_read_as_empty() {
    let bench = Bench::new();
    bench.mock.empty.store(true, Ordering::Relaxed);
    let (ledger, steps) = bench.read(None).await;
    assert_eq!(steps, 1);
    assert!(ledger.trips.is_empty() && ledger.holdings.positions.is_empty());
    assert!(ledger.complete);
}

#[tokio::test]
async fn an_isolate_spends_only_its_share_of_the_venues_budget() {
    let bench = Bench::new();
    let address = TestWallet::named("ada").address();
    let now = bench.clock.now();
    let mut refused = None;
    for _ in 0..WEIGHT_PER_MINUTE {
        if let Err(error) = bench.venue.snapshot(&address, &[], now).await {
            refused = Some(error);
            break;
        }
    }
    let minute = NOW.div_euclid(60_000) + 1;
    assert_eq!(
        refused,
        Some(VenueError::Busy {
            until: at(minute * 60_000)
        })
    );
    let reads = bench.mock.reads.load(Ordering::Relaxed);
    assert!(reads < u64::from(WEIGHT_PER_MINUTE / 10));
    let next = at(minute * 60_000);
    assert!(bench.venue.snapshot(&address, &[], next).await.is_ok());
}

/// Answers each request kind with one body.
struct Canned(Vec<(&'static str, Value)>);

#[async_trait::async_trait]
impl VenueTransport for Canned {
    async fn read(&self, request: Value) -> Result<String, VenueError> {
        let kind = request["type"].as_str().unwrap();
        self.0
            .iter()
            .find(|(name, _)| *name == kind)
            .map(|(_, body)| body.to_string())
            .ok_or(VenueError::Unavailable)
    }
}

fn canned(replies: Vec<(&'static str, Value)>) -> HyperliquidWallets {
    HyperliquidWallets::new(Arc::new(Canned(replies)))
}

const SPAN: (i64, i64) = (NOW - DAY, NOW);

fn stream() -> Stream {
    Stream {
        from: at(SPAN.0),
        next: at(SPAN.0),
    }
}

fn raw_fill(changes: Value) -> Value {
    let mut fill = json!({
        "coin": "BTC", "px": "100", "sz": "2", "side": "B", "time": NOW - HOUR,
        "startPosition": "0", "dir": "Open Long", "closedPnl": "0.0", "fee": "0.1",
        "feeToken": "USDC", "tid": 1, "oid": 1, "hash": "0x", "crossed": true, "twapId": null,
    });
    for (key, value) in changes.as_object().unwrap() {
        fill[key] = value.clone();
    }
    fill
}

async fn fills(fills: Vec<Value>) -> Result<Vec<Fill>, VenueError> {
    let meta = json!({
        "tokens": [{ "name": "USDC", "index": 0 }, { "name": "HYPE", "index": 150 }, { "name": "USDH", "index": 360 }],
        "universe": [{ "name": "@107", "tokens": [150, 0] }, { "name": "@232", "tokens": [150, 360] }],
    });
    let venue = canned(vec![("userFillsByTime", json!(fills)), ("spotMeta", meta)]);
    let address = TestWallet::named("ada").address();
    venue
        .fills(&address, stream(), at(SPAN.1), at(NOW))
        .await
        .map(|page| page.events)
}

#[tokio::test]
async fn fills_are_named_and_valued_by_what_they_trade() {
    let read = fills(vec![
        raw_fill(json!({})),
        raw_fill(json!({ "coin": "kPEPE", "side": "A", "fee": "-0.02" })),
        raw_fill(json!({ "coin": "xyz:TSLA" })),
        raw_fill(json!({ "coin": "flx:GOLD", "feeToken": "USDH", "closedPnl": "3" })),
        // The fee of a buy, taken from what was bought, is inside what it costs.
        raw_fill(json!({ "coin": "@107", "feeToken": "HYPE", "fee": "0.001" })),
        raw_fill(json!({ "coin": "@107", "side": "A", "closedPnl": "5" })),
        raw_fill(json!({ "coin": "@232", "side": "A", "closedPnl": "5", "feeToken": "USDH" })),
        raw_fill(json!({ "coin": "@999" })),
        raw_fill(json!({ "coin": "#12" })),
    ])
    .await
    .unwrap();
    let shown: Vec<_> = read
        .iter()
        .map(|fill| (fill.market.clone(), fill.gross, fill.fee))
        .collect();
    let zero = Some(Fixed::ZERO);
    assert_eq!(
        shown,
        [
            (Market::named("BTC-PERP"), zero, Some(usd("0.1"))),
            (Market::named("KPEPE-PERP"), zero, Some(usd("-0.02"))),
            (Market::named("xyz:TSLA-PERP"), zero, Some(usd("0.1"))),
            (Market::named("flx:GOLD-PERP"), None, None),
            (Market::named("HYPE-USDC"), zero, zero),
            (Market::named("HYPE-USDC"), Some(usd("5")), Some(usd("0.1"))),
            (Market::named("HYPE-SPOT"), None, None),
            (Market::named("@999"), zero, Some(usd("0.1"))),
            (Market::named("Outcomes"), zero, None),
        ]
    );
    assert_eq!(read[1].size, usd("-2"));
}

#[tokio::test]
async fn only_this_wallets_liquidation_is_its_own() {
    let own = TestWallet::named("ada").address().checksummed();
    let read = fills(vec![
        raw_fill(json!({ "liquidation": { "liquidatedUser": own, "markPx": "1", "method": "market" } })),
        raw_fill(json!({ "liquidation": { "liquidatedUser": TestWallet::named("bob").address().checksummed() } })),
    ])
    .await
    .unwrap();
    assert!(read[0].liquidated && !read[1].liquidated);
}

#[tokio::test]
async fn malformed_fills_are_refused_whole() {
    for bad in [
        json!({ "px": "NaN" }),
        json!({ "px": "0" }),
        json!({ "sz": "0" }),
        json!({ "side": "X" }),
        json!({ "coin": "<b>" }),
        json!({ "coin": "" }),
        json!({ "fee": "1e9" }),
        json!({ "startPosition": "99999999999999999999" }),
        // Outside what was asked.
        json!({ "time": NOW }),
        json!({ "time": NOW - 2 * DAY }),
        json!({ "time": "soon" }),
    ] {
        let shown = bad.to_string();
        assert!(
            fills(vec![raw_fill(json!({})), raw_fill(bad)])
                .await
                .is_err(),
            "{shown}"
        );
    }
    let late = raw_fill(json!({ "time": NOW - 1 }));
    assert!(
        fills(vec![late, raw_fill(json!({}))]).await.is_err(),
        "out of order"
    );
    assert!(fills(vec![raw_fill(json!({})); 2_001]).await.is_err());
}

#[tokio::test]
async fn a_full_page_is_continued_from_its_last_millisecond() {
    let page: Vec<Value> = (0..500)
        .map(|index| raw_fill(json!({ "time": NOW - HOUR + index / 100 })))
        .collect();
    let venue = canned(vec![("userFillsByTime", json!(page))]);
    let address = TestWallet::named("ada").address();
    let page = venue
        .fills(&address, stream(), at(SPAN.1), at(NOW))
        .await
        .unwrap();
    assert_eq!(page.next, at(NOW - HOUR + 4));
    assert_eq!(page.events.len(), 400);
}

#[tokio::test]
async fn ledger_updates_are_flows_only_when_they_leave_or_enter() {
    let ada = TestWallet::named("ada")
        .address()
        .checksummed()
        .to_lowercase();
    let bob = TestWallet::named("bob")
        .address()
        .checksummed()
        .to_lowercase();
    let cases = [
        (
            json!({ "type": "deposit", "usdc": "100" }),
            Some(Some("100")),
        ),
        (
            json!({ "type": "withdraw", "usdc": "40", "fee": "1" }),
            Some(Some("-40")),
        ),
        (
            json!({ "type": "accountClassTransfer", "usdc": "5", "toPerp": true }),
            None,
        ),
        (
            json!({ "type": "vaultDeposit", "vault": bob, "usdc": "5" }),
            None,
        ),
        (
            json!({ "type": "liquidation", "liquidatedNtlPos": "5" }),
            None,
        ),
        (
            json!({ "type": "internalTransfer", "usdc": "7", "user": ada, "destination": bob }),
            Some(Some("-7")),
        ),
        (
            json!({ "type": "internalTransfer", "usdc": "7", "user": bob, "destination": ada }),
            Some(Some("7")),
        ),
        (
            json!({ "type": "subAccountTransfer", "usdc": "7", "user": ada, "destination": bob }),
            Some(Some("-7")),
        ),
        (
            json!({ "type": "send", "usdcValue": "9", "user": ada, "destination": ada, "token": "HYPE" }),
            None,
        ),
        (
            json!({ "type": "spotTransfer", "usdcValue": "9", "user": bob, "destination": ada }),
            Some(Some("9")),
        ),
        (
            json!({ "type": "spotTransfer", "user": bob, "destination": ada }),
            Some(None),
        ),
        (json!({ "type": "rewardsClaim", "amount": "3" }), Some(None)),
        (json!({ "type": "somethingNew" }), Some(None)),
    ];
    for (delta, expected) in cases {
        let body = json!([{ "time": NOW - HOUR, "hash": "0x", "delta": delta }]);
        let venue = canned(vec![("userNonFundingLedgerUpdates", body)]);
        let address = TestWallet::named("ada").address();
        let page = venue
            .flows(&address, stream(), at(SPAN.1), at(NOW))
            .await
            .unwrap();
        let read = page.events.first().map(|flow| flow.amount);
        assert_eq!(read, expected.map(|amount| amount.map(usd)), "{delta}");
    }
}

#[test]
fn funding_on_another_exchange_counts_once_its_collateral_is_known() {
    let mut ledger = ledger();
    let payment = |market: &str| Funding {
        at: at(NOW - HOUR),
        market: Market::named(market),
        amount: usd("2"),
    };
    ledger.venues.insert("xyz".into(), true);
    ledger.venues.insert("flx".into(), false);
    for market in ["xyz:TSLA-PERP", "flx:GOLD-PERP", "new:A-PERP"] {
        ledger.funding(&payment(market)).unwrap();
    }
    let markets = &ledger.points[3].1.markets;
    assert_eq!(markets[&Market::named("xyz:TSLA-PERP")].funding, usd("2"));
    assert!(!markets[&Market::named("xyz:TSLA-PERP")].unknown);
    assert!(
        markets[&Market::named("flx:GOLD-PERP")].unknown
            && markets[&Market::named("new:A-PERP")].unknown
    );
}

#[tokio::test]
async fn history_the_venue_forgot_is_not_claimed() {
    let mut ledger = ledger();
    ledger.fills_read = 9_500;
    ledger.first_fill = Some(at(NOW - HOUR));
    let target = ledger.target();
    for stream in [&mut ledger.fills, &mut ledger.funding, &mut ledger.flows] {
        stream.next = target;
    }
    ledger.finish();
    assert_eq!(ledger.fills.from, at(NOW - HOUR));
    // And when it lost some while the wallet was read, the positions give it away.
    let bench = Bench::new();
    bench.mock.kept_fills.store(30, Ordering::Relaxed);
    let (ledger, _) = bench.read(None).await;
    let (oldest, rest) = ledger.trips.split_first().unwrap();
    assert!(rest.iter().all(Trip::whole));
    assert!(oldest.whole() || oldest.net().unwrap().is_none());
}

#[tokio::test]
async fn a_linked_wallet_backfills_from_epoch_and_resumes_after_an_outage() {
    let bench = Bench::new();
    bench.advance(180 * DAY);
    let (expected, _) = bench.read(None).await;
    let mut old = expected.clone();
    old.version = 1;
    old.trips.drain(..old.trips.len() - 7);
    let start = old.trips[0].opened.unwrap();
    old.fills.from = start;
    old.trips_from = start;
    let old = Ledger::from_stored(&serde_json::to_string(&old).unwrap()).unwrap();
    assert!(sync::due(Some(&old), old.holdings.at));
    assert!(!old.settled());
    bench.mock.page.store(500, Ordering::Relaxed);
    let progress = bench.step(Some(old)).await.unwrap();
    assert!(progress.previous.is_some());
    assert_eq!(progress.previous.as_ref().unwrap().trips.len(), 7);
    bench.mock.down.store(true, Ordering::Relaxed);
    assert!(bench.step(Some(progress.clone())).await.is_err());
    bench.mock.down.store(false, Ordering::Relaxed);
    let saved = serde_json::to_string(&progress).unwrap();
    let (finished, _) = bench.read(Ledger::from_stored(&saved)).await;
    assert_eq!(finished.trips, expected.trips);
    assert!(finished.previous.is_none() && finished.settled());
    assert_eq!(bench.read(Some(finished)).await.0.trips, expected.trips);
}

#[test]
fn trades_after_a_lagging_curve_are_read_and_reconciled_when_points_arrive() {
    let mut ledger = Ledger::open(&[point(NOW - DAY, "1000", "0")], holdings(NOW));
    assert_eq!(ledger.target(), at(NOW + 1));
    ledger
        .fill(&fill(NOW - 2, "1", "10", "0", "0", "0.1"))
        .unwrap();
    ledger
        .fill(&fill(NOW - 1, "-1", "11", "1", "1", "0.1"))
        .unwrap();
    assert_eq!(ledger.trips.len(), 1);
    let body = serde_json::to_string(&ledger).unwrap();
    let mut restored = Ledger::from_stored(&body).unwrap();
    for _ in 0..2 {
        restored
            .observe(&[point(NOW, "1000.8", "0.8")], holdings(NOW))
            .unwrap();
        let sums = &restored.points.last().unwrap().1.markets[&Market::named("BTC-PERP")];
        assert_eq!(sums.gains, usd("1"));
        assert_eq!(sums.fees, usd("0.2"));
    }
}
