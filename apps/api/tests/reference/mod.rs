//! The archived scenario of 2026 as a wallet that was read: what the venue would have said of it and
//! what the ledger would hold. Test-only, and shared with the `portfolio_fixture` example.

use std::collections::BTreeMap;

use dexera_api::{
    clock::{Clock, SystemClock, Timestamp},
    store::WalletId,
    wallets::{
        WalletName,
        ledger::{Holdings, Ledger, Point, Position, Trip},
        market::Market,
        ownership::testing::TestWallet,
        store::{StoredLedger, WalletRecord},
        units::Fixed,
    },
};
use serde::Deserialize;

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Scenario {
    initial_balance_cents: i64,
    pub points: Vec<Observation>,
    pub trades: Vec<Trade>,
}

#[derive(Deserialize, Clone)]
pub struct Observation {
    date: String,
    /// In cents.
    prices: BTreeMap<String, i64>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Trade {
    /// Ends in its number.
    id: String,
    asset: String,
    side: Side,
    quantity_micros: i64,
    entry_date: String,
    entry_price_cents: i64,
    entry_fee_cents: i64,
    exit: Option<Exit>,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Side {
    Long,
    Short,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Exit {
    date: String,
    price_cents: i64,
    fee_cents: i64,
}

/// Midnight, UTC, of a day of 2026.
fn date(text: &str) -> Timestamp {
    assert_eq!(&text[..4], "2026");
    let month: usize = text[5..7].parse().unwrap();
    let day: i64 = text[8..10].parse().unwrap();
    let before = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334][month - 1];
    Timestamp::from_unix_ms(1_767_225_600_000 + (before + day - 1) * 86_400_000)
}

fn cents(value: i64) -> Fixed {
    Fixed::from_units(value * (Fixed::SCALE / 100))
}

impl Trade {
    fn number(&self) -> u32 {
        self.id.rsplit('-').next().unwrap().parse().unwrap()
    }

    fn market(&self) -> Market {
        Market::perpetual(&self.asset)
    }

    fn opened(&self) -> Timestamp {
        date(&self.entry_date)
    }

    fn closed(&self) -> Option<Timestamp> {
        self.exit.as_ref().map(|exit| date(&exit.date))
    }

    fn size(&self) -> Fixed {
        Fixed::from_units(self.quantity_micros * (Fixed::SCALE / 1_000_000))
    }

    /// Its result at a price in cents, before fees, to the nearest cent.
    fn result(&self, price: i64) -> Fixed {
        let moved = (price - self.entry_price_cents) * self.quantity_micros;
        let rounded = (moved.abs() + 500_000) / 1_000_000 * moved.signum();
        cents(match self.side {
            Side::Long => rounded,
            Side::Short => -rounded,
        })
    }

    fn trip(&self) -> Trip {
        let (size, exit) = (self.size(), self.exit.as_ref());
        Trip {
            number: self.number(),
            market: self.market(),
            short: self.side == Side::Short,
            opened: Some(self.opened()),
            closed: self.closed(),
            entered: size,
            entry_value: size.times(cents(self.entry_price_cents)).unwrap(),
            exited: exit.map_or(Fixed::ZERO, |_| size),
            exit_value: exit.map_or(Fixed::ZERO, |exit| {
                size.times(cents(exit.price_cents)).unwrap()
            }),
            gross: exit.map_or(Fixed::ZERO, |exit| self.result(exit.price_cents)),
            fees: cents(self.entry_fee_cents + exit.map_or(0, |exit| exit.fee_cents)),
            funding: Fixed::ZERO,
            liquidated: false,
            unknown: false,
        }
    }

    fn position(&self, price: i64) -> Position {
        let size = self.size();
        Position {
            market: self.market(),
            size: match self.side {
                Side::Long => size,
                Side::Short => size.negated().unwrap(),
            },
            entry_price: Some(cents(self.entry_price_cents)),
            value: size.times(cents(price)).unwrap(),
            unrealized: self.result(price),
            liquidation_price: None,
            leverage: None,
            isolated: false,
            margin_used: None,
            return_on_equity: None,
            funding_since_open: None,
        }
    }
}

impl Scenario {
    /// What the venue says of the account at each observation.
    fn points(&self) -> Vec<Point> {
        let opening = date(&self.points[0].date);
        self.points
            .iter()
            .map(|observed| {
                let at = date(&observed.date);
                let mut equity = cents(self.initial_balance_cents);
                for trade in self.trades.iter().filter(|trade| trade.opened() <= at) {
                    let exit = trade.exit.as_ref().filter(|exit| date(&exit.date) <= at);
                    let mut moved = match exit {
                        Some(exit) if date(&exit.date) <= opening => Fixed::ZERO,
                        Some(exit) => trade
                            .result(exit.price_cents)
                            .minus(cents(exit.fee_cents))
                            .unwrap(),
                        None => trade.result(observed.prices[&trade.asset]),
                    };
                    if trade.opened() > opening {
                        moved = moved.minus(cents(trade.entry_fee_cents)).unwrap();
                    }
                    equity = equity.plus(moved).unwrap();
                }
                Point {
                    at,
                    equity,
                    pnl: equity.minus(cents(self.initial_balance_cents)).unwrap(),
                }
            })
            .collect()
    }

    fn holdings(&self, at: Timestamp) -> Holdings {
        let prices = &self.points.last().unwrap().prices;
        Holdings {
            at,
            positions: self
                .trades
                .iter()
                .filter(|trade| trade.exit.is_none())
                .map(|trade| trade.position(prices[&trade.asset]))
                .collect(),
            balances: Vec::new(),
            vaults: Some(Fixed::ZERO),
            sub_accounts: Some(0),
            margin: None,
            orders: Vec::new(),
        }
    }

    fn ledger(&self) -> Ledger {
        let points = self.points();
        let now = points.last().unwrap().at;
        let mut ledger = Ledger::open(&points, self.holdings(now)).unwrap();
        for trade in &self.trades {
            let gross = trade.trip().gross;
            for (at, fee, gross) in [
                (Some(trade.opened()), trade.entry_fee_cents, Fixed::ZERO),
                (
                    trade.closed(),
                    trade.exit.as_ref().map_or(0, |exit| exit.fee_cents),
                    gross,
                ),
            ] {
                let Some((_, interval)) = at.and_then(|at| {
                    // The opening says what was there before, and counts nothing.
                    ledger
                        .points
                        .iter_mut()
                        .skip(1)
                        .find(|(point, _)| point.at == at)
                }) else {
                    continue;
                };
                let sums = interval.markets.entry(trade.market()).or_default();
                let side = if gross.sign() > 0 {
                    &mut sums.gains
                } else {
                    &mut sums.losses
                };
                *side = side.plus(gross).unwrap();
                sums.fees = sums.fees.plus(cents(fee)).unwrap();
            }
        }
        ledger.trips = self
            .trades
            .iter()
            .filter(|trade| trade.exit.is_some())
            .map(Trade::trip)
            .collect();
        let target = ledger.target();
        for stream in [&mut ledger.fills, &mut ledger.funding, &mut ledger.flows] {
            stream.next = target;
        }
        ledger.finish();
        ledger
    }

    /// The wallet, or none while nothing was ever observed. Its id is the same every time.
    pub fn wallet(&self) -> Option<StoredLedger> {
        (!self.points.is_empty()).then(|| StoredLedger {
            wallet: WalletRecord {
                id: WalletId::parse("de300000-0000-4000-8000-000000000000").unwrap(),
                address: TestWallet::named("reference").address(),
                name: WalletName::try_from("Reference".to_owned()).unwrap(),
                linked_at: SystemClock.now(),
                verified_at: SystemClock.now(),
            },
            revision: 1,
            ledger: Some(self.ledger()),
        })
    }
}
