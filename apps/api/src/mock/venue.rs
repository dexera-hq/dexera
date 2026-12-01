//! A simulated Hyperliquid for wallets: it answers the same requests with the same shapes, so the
//! real adapter, ledger and accounting run over it offline. Everything it says follows from the
//! time alone, whatever the address, and its figures agree with each other exactly, so a test can
//! demand that they reconcile. Local only.

use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
};

use async_trait::async_trait;
use serde_json::{Value, json};

use crate::{
    clock::Clock,
    wallets::{
        units::Fixed,
        venue::{VenueError, VenueTransport},
    },
};

const HOUR_MS: i64 = 3_600_000;
/// Hours between fills. Eight fills make a round: two that open, two that close, then a reversal.
const STEP_HOURS: i64 = 3;
/// An account begins a month before the month it is first asked about, so its past stays the same.
const MONTH_MS: i64 = 30 * 24 * HOUR_MS;
/// When it withdrew, after it began.
const WITHDRAWAL_HOUR: i64 = 20 * 24;
/// Deposited first, and what it withdrew later.
const DEPOSIT: i64 = 10_000;
const WITHDRAWAL: i64 = 1_500;

struct Coin {
    name: &'static str,
    price: i64,
    /// In eighths of a unit, so every product is exact.
    size: i64,
}

const COINS: [Coin; 3] = [
    Coin {
        name: "BTC",
        price: 64_000,
        size: 1,
    },
    Coin {
        name: "ETH",
        price: 3_200,
        size: 8,
    },
    Coin {
        name: "SOL",
        price: 160,
        size: 80,
    },
];

/// A whole dollar price that wanders within about 4% of the coin's own.
fn price(coin: &Coin, hour: i64) -> i64 {
    let phase = (hour * 7 + coin.price / 160).rem_euclid(96);
    let wave = (phase - 48).abs() - 24;
    let noise = (hour * 2_654_435_761).rem_euclid(17) - 8;
    (coin.price * (1_000 + wave + noise / 2) / 1_000).max(1)
}

fn decimal(value: Fixed) -> String {
    let units = value.units();
    format!(
        "{}{}.{:08}",
        if units < 0 { "-" } else { "" },
        units.unsigned_abs() / Fixed::SCALE as u64,
        units.unsigned_abs() % Fixed::SCALE as u64
    )
}

const EIGHTH: i64 = Fixed::SCALE / 8;

/// An event of the account, in dollars of 1e-8 and sizes of an eighth.
struct Event {
    at: i64,
    coin: usize,
    kind: Kind,
}

enum Kind {
    Fill {
        size: i64,
        start: i64,
        price: i64,
        gross: i64,
        fee: i64,
        id: i64,
    },
    Funding {
        amount: i64,
        size: i64,
    },
    Flow(i64),
}

#[derive(Default, Clone, Copy)]
struct Held {
    /// Eighths of a unit.
    size: i64,
    /// What the position cost, in 1e-8 dollars, always positive.
    cost: i64,
}

/// The whole account, replayed from its beginning to `now`.
struct Account {
    events: Vec<Event>,
    /// Hourly: the time, account value and P&L.
    history: Vec<(i64, i64, i64)>,
    held: [Held; COINS.len()],
    now_hour: i64,
}

impl Account {
    fn replay(born: i64, now: i64) -> Self {
        let now_hour = now.div_euclid(HOUR_MS);
        let start = born.div_euclid(HOUR_MS);
        let mut account = Self {
            events: Vec::new(),
            history: vec![(start * HOUR_MS - 1, 0, 0)],
            held: [Held::default(); COINS.len()],
            now_hour,
        };
        let (mut flows, mut earned) = (0, 0);
        for hour in start..=now_hour {
            let since = hour - start;
            let at = hour * HOUR_MS + 1_000;
            if at > now {
                break;
            }
            if since == 0 {
                flows += DEPOSIT * Fixed::SCALE;
                account.push(at, 0, Kind::Flow(DEPOSIT * Fixed::SCALE));
            } else if since == WITHDRAWAL_HOUR {
                flows -= WITHDRAWAL * Fixed::SCALE;
                account.push(at, 0, Kind::Flow(-WITHDRAWAL * Fixed::SCALE));
            }
            for (index, coin) in COINS.iter().enumerate() {
                let held = account.held[index];
                if held.size != 0 && since % 8 == 0 {
                    // Longs pay a ten-thousandth of the size's value.
                    let amount = -(held.size * EIGHTH * price(coin, hour)) / 10_000;
                    earned += amount;
                    account.push(
                        at,
                        index,
                        Kind::Funding {
                            amount,
                            size: held.size,
                        },
                    );
                }
            }
            if since > 0 && since % STEP_HOURS == 0 {
                let round = since / STEP_HOURS;
                let index = (round / 8 % COINS.len() as i64) as usize;
                earned += account.trade(index, round, hour, at + 1_000);
            }
            let open: i64 = COINS
                .iter()
                .zip(account.held)
                .map(|(coin, held)| {
                    let worth = held.size.abs() * EIGHTH * price(coin, hour);
                    (worth - held.cost) * held.size.signum()
                })
                .sum();
            let pnl = earned + open;
            account
                .history
                .push(((hour * HOUR_MS + 5_000).min(now), flows + pnl, pnl));
        }
        account
    }

    fn push(&mut self, at: i64, coin: usize, kind: Kind) {
        self.events.push(Event { at, coin, kind });
    }

    /// One fill of the round, and what it earned after its fee.
    fn trade(&mut self, index: usize, round: i64, hour: i64, at: i64) -> i64 {
        let coin = &COINS[index];
        let held = self.held[index];
        let direction = if round / 8 % 2 == 0 { 1 } else { -1 };
        let size = match round % 8 {
            0 | 1 => coin.size * direction,
            2 => -coin.size * direction,
            // Through zero to the other side.
            3 => -coin.size * 3 * direction,
            4 => coin.size * direction,
            // Flat again, whatever is left.
            5 => -held.size,
            _ => 0,
        };
        if size == 0 {
            return 0;
        }
        let price = price(coin, hour);
        let closing = if held.size.signum() * size.signum() < 0 {
            size.abs().min(held.size.abs())
        } else {
            0
        };
        let opening = size.abs() - closing;
        let released = if closing == 0 {
            0
        } else {
            (i128::from(held.cost) * i128::from(closing) / i128::from(held.size.abs())) as i64
        };
        let gross = (closing * EIGHTH * price - released) * held.size.signum();
        // 4.5 in ten thousand.
        let fee = size.abs() * EIGHTH * price / 10_000 * 9 / 2;
        let end = held.size + size;
        self.held[index] = Held {
            size: end,
            cost: if end == 0 {
                0
            } else if opening > 0 && held.size.signum() * size.signum() < 0 {
                opening * EIGHTH * price
            } else {
                held.cost - released + opening * EIGHTH * price
            },
        };
        self.push(
            at,
            index,
            Kind::Fill {
                size,
                start: held.size,
                price,
                gross,
                fee,
                id: hour * 8 + index as i64,
            },
        );
        gross - fee
    }

    fn window(&self, request: &Value) -> impl Iterator<Item = &Event> {
        let from = request["startTime"].as_i64().unwrap_or(0);
        let until = request["endTime"].as_i64().unwrap_or(i64::MAX);
        self.events
            .iter()
            .filter(move |event| event.at >= from && event.at <= until)
    }

    fn fills(&self, request: &Value) -> Value {
        self.window(request)
            .filter_map(|event| match &event.kind {
                Kind::Fill {
                    size,
                    start,
                    price,
                    gross,
                    fee,
                    id,
                } => Some(json!({
                    "coin": COINS[event.coin].name,
                    "px": price.to_string(),
                    "sz": decimal(Fixed::from_units(size.abs() * EIGHTH)),
                    "side": if *size > 0 { "B" } else { "A" },
                    "time": event.at,
                    "startPosition": decimal(Fixed::from_units(start * EIGHTH)),
                    "dir": "Simulated",
                    "closedPnl": decimal(Fixed::from_units(*gross)),
                    "fee": decimal(Fixed::from_units(*fee)),
                    "feeToken": "USDC",
                    "tid": id,
                    "oid": id,
                    "hash": "0x",
                    "crossed": true,
                })),
                _ => None,
            })
            .collect()
    }

    fn funding(&self, request: &Value) -> Value {
        self.window(request)
            .filter_map(|event| match &event.kind {
                Kind::Funding { amount, size } => Some(json!({
                    "time": event.at,
                    "hash": "0x",
                    "delta": {
                        "type": "funding",
                        "coin": COINS[event.coin].name,
                        "usdc": decimal(Fixed::from_units(*amount)),
                        "szi": decimal(Fixed::from_units(size * EIGHTH)),
                        "fundingRate": "0.0001",
                        "nSamples": null,
                    },
                })),
                _ => None,
            })
            .collect()
    }

    fn flows(&self, request: &Value) -> Value {
        self.window(request)
            .filter_map(|event| match &event.kind {
                Kind::Flow(amount) => Some(json!({
                    "time": event.at,
                    "hash": "0x",
                    "delta": {
                        "type": if *amount > 0 { "deposit" } else { "withdraw" },
                        "usdc": decimal(Fixed::from_units(amount.abs())),
                    },
                })),
                _ => None,
            })
            .collect()
    }

    fn history(&self, now: i64) -> Value {
        let last = self.history.last().map_or(0, |(_, _, pnl)| *pnl);
        let period = |days: i64, every: usize| {
            let from = now - days * 24 * HOUR_MS;
            let kept: Vec<_> = self.history.iter().filter(|(at, ..)| *at >= from).collect();
            let base = kept.first().map_or(last, |(_, _, pnl)| *pnl);
            let shown = || {
                let end = kept.len() - 1;
                kept.iter()
                    .enumerate()
                    .filter(move |(index, _)| (end - index) % every == 0 || *index == 0)
                    .map(|(_, point)| *point)
            };
            // The last is answered as of the moment it is asked.
            let at = move |point: &(i64, i64, i64)| {
                if point.0 == kept_last(&self.history) {
                    now
                } else {
                    point.0
                }
            };
            json!({
                "accountValueHistory": shown()
                    .map(|point| json!([at(point), decimal(Fixed::from_units(point.1))]))
                    .collect::<Vec<_>>(),
                "pnlHistory": shown()
                    .map(|point| json!([at(point), decimal(Fixed::from_units(point.2 - base))]))
                    .collect::<Vec<_>>(),
                "vlm": "0.0",
            })
        };
        json!([
            ["day", period(1, 1)],
            ["week", period(7, 3)],
            ["month", period(30, 24)],
            ["allTime", period(400, 24 * 7)],
        ])
    }

    fn positions(&self) -> Value {
        COINS
            .iter()
            .zip(self.held)
            .filter(|(_, held)| held.size != 0)
            .map(|(coin, held)| {
                let worth = held.size.abs() * EIGHTH * price(coin, self.now_hour);
                let entry = held.cost / (held.size.abs() * EIGHTH / 1_000) * Fixed::SCALE / 1_000;
                json!({
                    "type": "oneWay",
                    "position": {
                        "coin": coin.name,
                        "szi": decimal(Fixed::from_units(held.size * EIGHTH)),
                        "entryPx": decimal(Fixed::from_units(entry)),
                        "positionValue": decimal(Fixed::from_units(worth)),
                        "unrealizedPnl": decimal(Fixed::from_units((worth - held.cost) * held.size.signum())),
                        "leverage": { "type": "cross", "value": 10 },
                        "liquidationPx": null,
                        "marginUsed": decimal(Fixed::from_units(worth / 10)),
                        "cumFunding": { "allTime": "0", "sinceOpen": "0", "sinceChange": "0" },
                    },
                })
            })
            .collect()
    }
}

fn kept_last(history: &[(i64, i64, i64)]) -> i64 {
    history.last().map_or(0, |(at, ..)| *at)
}

/// Answers for any address. Its switches are for tests.
pub struct MockVenue {
    clock: Arc<dyn Clock>,
    born: i64,
    /// No address has any history.
    pub empty: AtomicBool,
    pub down: AtomicBool,
    /// The longest page it answers.
    pub page: AtomicUsize,
    /// The latest fills it still has, as the venue forgets older ones.
    pub kept_fills: AtomicUsize,
    /// Requests answered.
    pub reads: AtomicU64,
}

impl MockVenue {
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        let born = (clock.now().unix_ms().div_euclid(MONTH_MS) - 1) * MONTH_MS;
        Self {
            clock,
            born,
            empty: AtomicBool::new(false),
            down: AtomicBool::new(false),
            page: AtomicUsize::new(2_000),
            kept_fills: AtomicUsize::new(usize::MAX),
            reads: AtomicU64::new(0),
        }
    }

    fn cut(&self, events: Value) -> Value {
        match events {
            Value::Array(mut events) => {
                events.truncate(self.page.load(Ordering::Relaxed));
                Value::Array(events)
            }
            other => other,
        }
    }

    fn answer(&self, request: &Value) -> Value {
        let now = self.clock.now().unix_ms();
        let kind = request["type"].as_str().unwrap_or_default();
        if self.empty.load(Ordering::Relaxed) {
            let zeros = json!({
                "accountValueHistory": [[now - 86_400_000, "0.0"], [now, "0.0"]],
                "pnlHistory": [[now - 86_400_000, "0.0"], [now, "0.0"]],
                "vlm": "0.0",
            });
            return match kind {
                "portfolio" => json!([["allTime", zeros]]),
                "clearinghouseState" => json!({ "assetPositions": [] }),
                "spotClearinghouseState" => json!({ "balances": [] }),
                "subAccounts" => Value::Null,
                _ => json!([]),
            };
        }
        let account = Account::replay(self.born, now);
        match kind {
            "portfolio" => account.history(now),
            "clearinghouseState" if request["dex"] != "" => json!({ "assetPositions": [] }),
            "clearinghouseState" => json!({ "assetPositions": account.positions() }),
            "spotClearinghouseState" => json!({ "balances": [
                { "coin": "USDC", "token": 0, "total": "0.0", "hold": "0.0", "entryNtl": "0.0" },
            ] }),
            "userFillsByTime" => {
                let mut fills = account.fills(request);
                if let Value::Array(fills) = &mut fills {
                    let all = account.fills(&json!({})).as_array().map_or(0, Vec::len);
                    let lost = all.saturating_sub(self.kept_fills.load(Ordering::Relaxed));
                    let first = account
                        .fills(&json!({}))
                        .get(lost)
                        .and_then(|fill| fill["time"].as_i64())
                        .unwrap_or(i64::MAX);
                    fills.retain(|fill| fill["time"].as_i64().is_some_and(|at| at >= first));
                }
                self.cut(fills)
            }
            "userFunding" => self.cut(account.funding(request)),
            "userNonFundingLedgerUpdates" => self.cut(account.flows(request)),
            "userVaultEquities" => json!([]),
            "spotMeta" => json!({ "tokens": [], "universe": [] }),
            "allMids" => json!({}),
            _ => Value::Null,
        }
    }
}

#[async_trait]
impl VenueTransport for MockVenue {
    async fn read(&self, request: Value) -> Result<String, VenueError> {
        self.reads.fetch_add(1, Ordering::Relaxed);
        if self.down.load(Ordering::Relaxed) {
            return Err(VenueError::Unavailable);
        }
        Ok(self.answer(&request).to_string())
    }
}
