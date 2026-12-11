//! A wallet's history, folded. Events are read oldest first and each is added once to one compact
//! document (ADR 0018), so accounting never holds a wallet's fills.
//!
//! Time is divided by the venue's own observations of account value and P&L (`points`, at most one
//! a day). Every event after one point and up to the next belongs to the next, so what is summed
//! between two points is exactly what the venue's figures moved by, and the two can be compared.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::{
    market::Market,
    units::{Fixed, Unreadable},
};
use crate::clock::Timestamp;

pub const VERSION: u8 = 2;
pub const HISTORY_START: Timestamp = Timestamp::from_unix_ms(0);
/// Markets summed apart in one interval; the rest share one line.
const MAX_MARKETS: usize = 12;
/// Markets a wallet may have a position in.
const MAX_OPEN: usize = 500;
/// Positions and balances kept of what a wallet holds.
pub const MAX_POSITIONS: usize = 256;
pub const MAX_BALANCES: usize = 100;

/// The venue's account value and cumulative P&L at one moment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Point {
    #[serde(rename = "t")]
    pub at: Timestamp,
    #[serde(rename = "e")]
    pub equity: Fixed,
    #[serde(rename = "p")]
    pub pnl: Fixed,
}

/// What one market did between two points.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sums {
    /// Gross results of closing fills, the positive ones and the negative ones.
    #[serde(rename = "g")]
    pub gains: Fixed,
    #[serde(rename = "l")]
    pub losses: Fixed,
    /// Positive is paid. Maker rebates are negative.
    #[serde(rename = "f")]
    pub fees: Fixed,
    /// Positive is received.
    #[serde(rename = "u")]
    pub funding: Fixed,
    /// Something here has no known value in dollars, so no total over it is whole.
    #[serde(rename = "x", default, skip_serializing_if = "std::ops::Not::not")]
    pub unknown: bool,
}

impl Sums {
    /// What it earned: results and funding less fees.
    pub fn net(&self) -> Result<Fixed, Unreadable> {
        self.gains
            .plus(self.losses)?
            .plus(self.funding)?
            .minus(self.fees)
    }

    fn add(&mut self, more: &Self) -> Result<(), Unreadable> {
        self.gains = self.gains.plus(more.gains)?;
        self.losses = self.losses.plus(more.losses)?;
        self.fees = self.fees.plus(more.fees)?;
        self.funding = self.funding.plus(more.funding)?;
        self.unknown |= more.unknown;
        Ok(())
    }
}

/// What happened between the previous point and one.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Interval {
    #[serde(rename = "m")]
    pub markets: BTreeMap<Market, Sums>,
    /// Deposits and transfers in, less withdrawals and transfers out. Never profit.
    #[serde(rename = "i")]
    pub flows: Fixed,
    #[serde(rename = "x", default, skip_serializing_if = "std::ops::Not::not")]
    pub flows_unknown: bool,
}

impl Interval {
    /// The line of `market`, or the one the rest share past `max` markets.
    fn line(&mut self, market: &Market, max: usize) -> &mut Sums {
        let known = self.markets.contains_key(market) || self.markets.len() < max;
        let line = if known {
            market.clone()
        } else {
            Market::other()
        };
        self.markets.entry(line).or_default()
    }

    /// Deposits less withdrawals, when all of them are known.
    pub fn known_flows(&self) -> Option<Fixed> {
        (!self.flows_unknown).then_some(self.flows)
    }

    pub fn add(&mut self, more: &Self) -> Result<(), Unreadable> {
        self.add_within(more, usize::MAX)
    }

    /// The same, with at most `max` markets apart.
    pub fn add_within(&mut self, more: &Self, max: usize) -> Result<(), Unreadable> {
        for (market, sums) in &more.markets {
            self.line(market, max).add(sums)?;
        }
        self.flows = self.flows.plus(more.flows)?;
        self.flows_unknown |= more.flows_unknown;
        Ok(())
    }
}

/// Accounting immediately before the fill that flattened or reversed this position.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExitBasis {
    pub quantity: Fixed,
    pub cost: Fixed,
    pub gross: Fixed,
    pub fees: Fixed,
}

/// A position from flat to flat, or so far.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Trip {
    #[serde(rename = "b", default, skip_serializing_if = "Option::is_none")]
    pub before_exit: Option<ExitBasis>,
    #[serde(rename = "n")]
    pub number: u32,
    #[serde(rename = "m")]
    pub market: Market,
    #[serde(rename = "s")]
    pub short: bool,
    /// None when it was opened before the fills that could be read.
    #[serde(rename = "o")]
    pub opened: Option<Timestamp>,
    #[serde(rename = "c")]
    pub closed: Option<Timestamp>,
    #[serde(rename = "q")]
    pub entered: Fixed,
    #[serde(rename = "v")]
    pub entry_value: Fixed,
    #[serde(rename = "r")]
    pub exited: Fixed,
    #[serde(rename = "w")]
    pub exit_value: Fixed,
    #[serde(rename = "g")]
    pub gross: Fixed,
    #[serde(rename = "f")]
    pub fees: Fixed,
    #[serde(rename = "u")]
    pub funding: Fixed,
    #[serde(rename = "l", default, skip_serializing_if = "std::ops::Not::not")]
    pub liquidated: bool,
    #[serde(rename = "x", default, skip_serializing_if = "std::ops::Not::not")]
    pub unknown: bool,
}

impl Trip {
    fn new(number: u32, market: &Market, short: bool, opened: Option<Timestamp>) -> Self {
        Self {
            number,
            before_exit: None,
            market: market.clone(),
            short,
            opened,
            closed: None,
            entered: Fixed::ZERO,
            entry_value: Fixed::ZERO,
            exited: Fixed::ZERO,
            exit_value: Fixed::ZERO,
            gross: Fixed::ZERO,
            fees: Fixed::ZERO,
            funding: Fixed::ZERO,
            liquidated: false,
            unknown: false,
        }
    }

    /// Whether every fill, fee and funding payment of the trade was read and has a value.
    pub fn whole(&self) -> bool {
        self.opened.is_some() && !self.unknown
    }

    /// After fees and funding, when all of them are known.
    pub fn net(&self) -> Result<Option<Fixed>, Unreadable> {
        if !self.whole() {
            return Ok(None);
        }
        Ok(Some(self.gross.minus(self.fees)?.plus(self.funding)?))
    }

    pub(crate) fn exit_basis(
        &self,
        quantity: Fixed,
        proceeds: Fixed,
        gross: Fixed,
        fees: Fixed,
    ) -> Result<ExitBasis, Unreadable> {
        // The prior closing proceeds and realized result give the cost already removed from inventory.
        let sold_cost = if self.short {
            proceeds.plus(gross)?
        } else {
            proceeds.minus(gross)?
        };
        Ok(ExitBasis {
            quantity,
            cost: self.entry_value.minus(sold_cost)?,
            gross,
            fees,
        })
    }

    fn enter(&mut self, size: Fixed, price: Fixed, fee: Fixed) -> Result<(), Unreadable> {
        self.entered = self.entered.plus(size)?;
        self.entry_value = self.entry_value.plus(size.times(price)?)?;
        self.fees = self.fees.plus(fee)?;
        Ok(())
    }

    fn exit(&mut self, size: Fixed, price: Fixed, fee: Fixed) -> Result<(), Unreadable> {
        self.exited = self.exited.plus(size)?;
        self.exit_value = self.exit_value.plus(size.times(price)?)?;
        self.fees = self.fees.plus(fee)?;
        Ok(())
    }
}

/// A perpetual position as the fills rebuild it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tracked {
    #[serde(rename = "s")]
    pub size: Fixed,
    #[serde(rename = "t")]
    pub trip: Option<Trip>,
}

/// What a fill traded.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Product {
    Perpetual,
    Spot,
}

/// A fill, as the adapter validated it.
#[derive(Debug, Clone)]
pub struct Fill {
    pub at: Timestamp,
    pub product: Product,
    pub market: Market,
    /// Positive buys.
    pub size: Fixed,
    pub price: Fixed,
    /// The position before it, of a perpetual.
    pub start: Fixed,
    /// The venue's result for what it closed, before fees. None when it is not in dollars.
    pub gross: Option<Fixed>,
    /// None when it was taken in a token without a known value.
    pub fee: Option<Fixed>,
    /// Whether this wallet was the one liquidated.
    pub liquidated: bool,
}

#[derive(Debug, Clone)]
pub struct Funding {
    pub at: Timestamp,
    pub market: Market,
    /// Positive is received, in the market's collateral.
    pub amount: Fixed,
}

/// Money or tokens that came in (positive) or went out.
#[derive(Debug, Clone)]
pub struct Flow {
    pub at: Timestamp,
    /// None when its value in dollars is not known.
    pub amount: Option<Fixed>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stream {
    /// Events at or after this were read.
    #[serde(rename = "f")]
    pub from: Timestamp,
    /// Events before this were read.
    #[serde(rename = "n")]
    pub next: Timestamp,
}

/// A venue position, as it is now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Position {
    pub market: Market,
    pub size: Fixed,
    pub entry_price: Option<Fixed>,
    pub value: Fixed,
    pub unrealized: Fixed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Balance {
    pub token: String,
    pub total: Fixed,
    /// None without a price: unknown, not zero.
    pub value: Option<Fixed>,
}

/// What the account holds, as it was last read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Holdings {
    pub at: Timestamp,
    pub positions: Vec<Position>,
    pub balances: Vec<Balance>,
    /// Deposited in vaults, inside the venue's account value. None when it could not be read.
    pub vaults: Option<Fixed>,
    /// Sub-accounts, whose records are not part of this wallet's.
    pub sub_accounts: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ledger {
    pub version: u8,
    /// Last published v1 state while a resumable replacement is being built.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub previous: Option<Box<Ledger>>,
    /// Each with what happened since the one before. The first is the opening and has nothing.
    pub points: Vec<(Point, Interval)>,
    /// Aggregates newer than the last equity observation, awaiting their interval endpoint.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pending: BTreeMap<Timestamp, Interval>,
    pub fills: Stream,
    pub funding: Stream,
    pub flows: Stream,
    /// Whether the first read of all three is done.
    pub complete: bool,
    /// Fills read by the first sync, and when the first of them was.
    pub fills_read: u32,
    pub first_fill: Option<Timestamp>,
    pub tracked: BTreeMap<Market, Tracked>,
    pub trips: Vec<Trip>,
    /// Closed trades up to this may have been dropped.
    pub trips_from: Timestamp,
    pub next_trip: u32,
    /// Builder-deployed perpetual exchanges the wallet traded on, and whether its fills there were
    /// all in dollars. Their funding does not say what it is in.
    pub venues: BTreeMap<String, bool>,
    pub holdings: Holdings,
}

/// The venue keeps the latest 10,000 fills. A first sync that read nearly that many may have missed
/// older ones, so its history starts at the first it saw.
const TRUNCATED_FILLS: u32 = 9_000;

impl Ledger {
    /// An unread ledger. The venue can have executions before any equity observations.
    pub fn open(observed: &[Point], holdings: Holdings) -> Self {
        let points = daily(observed, holdings.at);

        let stream = Stream {
            from: HISTORY_START,
            next: HISTORY_START,
        };
        Self {
            version: VERSION,
            previous: None,
            points: points
                .into_iter()
                .map(|point| (point, Interval::default()))
                .collect(),
            pending: BTreeMap::new(),
            fills: stream,
            funding: stream,
            flows: stream,
            complete: false,
            fills_read: 0,
            first_fill: None,
            tracked: BTreeMap::new(),
            trips: Vec::new(),
            trips_from: HISTORY_START,
            next_trip: 1,
            venues: BTreeMap::new(),
            holdings,
        }
    }

    /// A document as it was stored, when this code can read it.
    pub fn from_stored(body: &str) -> Option<Self> {
        serde_json::from_str(body).ok().filter(|ledger: &Self| {
            ledger.version == VERSION || (ledger.version == 1 && !ledger.points.is_empty())
        })
    }

    pub fn latest(&self) -> Point {
        self.points.last().map_or(
            Point {
                at: self.holdings.at,
                equity: Fixed::ZERO,
                pnl: Fixed::ZERO,
            },
            |(point, _)| *point,
        )
    }

    /// Read through the holdings snapshot even if the equity observations lag.
    pub fn target(&self) -> Timestamp {
        after(self.holdings.at)
    }

    /// The venue knows nothing of this address: it never held or traded anything there.
    pub fn untouched(&self) -> bool {
        self.first_fill.is_none()
            && self.holdings.positions.is_empty()
            && self.holdings.balances.is_empty()
            && self
                .points
                .iter()
                .all(|(point, _)| point.equity == Fixed::ZERO && point.pnl == Fixed::ZERO)
    }

    /// Fills, funding and flows.
    pub fn streams(&self) -> [Stream; 3] {
        [self.fills, self.funding, self.flows]
    }

    /// Whether every stream has been read up to the last observation.
    pub fn caught_up(&self) -> bool {
        self.streams()
            .iter()
            .all(|stream| stream.next >= self.target())
    }

    /// Whether the first read is done and nothing waits to be read.
    pub fn settled(&self) -> bool {
        self.version == VERSION && self.complete && self.caught_up()
    }

    /// How much of the first read is done, from 0 to 1.
    pub fn progress(&self) -> f64 {
        if self.complete {
            return 1.0;
        }
        let target = self.target().unix_ms();
        let share = |stream: Stream| {
            let whole = (target - stream.from.unix_ms()).max(1) as f64;
            ((stream.next.unix_ms() - stream.from.unix_ms()) as f64 / whole).clamp(0.0, 1.0)
        };
        let streams = self.streams();
        streams.map(share).iter().sum::<f64>() / streams.len() as f64
    }

    /// Takes the venue's latest observations. A day keeps its last one, moved only while nothing
    /// after the one it replaces was read, so an event never changes interval. Observations before
    /// the last known point are ignored.
    pub fn observe(&mut self, observed: &[Point], holdings: Holdings) -> Result<(), Unreadable> {
        for point in daily(observed, holdings.at) {
            let Some((last, _)) = self.points.last() else {
                self.points.push((point, Interval::default()));
                continue;
            };
            let last = *last;
            if point.at <= last.at {
                continue;
            }
            if point.at.day() == last.at.day() && self.points.len() > 1 {
                if let Some((latest, _)) = self.points.last_mut() {
                    *latest = point;
                }
            } else {
                self.points.push((point, Interval::default()));
            }
        }
        if let Some((latest, _)) = self.points.last() {
            let tail = self.pending.split_off(&after(latest.at));
            for (at, sums) in std::mem::replace(&mut self.pending, tail) {
                if let Some(interval) = self.interval(at) {
                    interval.add_within(&sums, MAX_MARKETS)?;
                }
            }
        }
        self.holdings = holdings;
        Ok(())
    }

    /// Once the first read is done, decides where the fills that could be read begin.
    pub fn finish(&mut self) {
        if !self.complete && self.caught_up() {
            self.complete = true;
            if self.fills_read >= TRUNCATED_FILLS
                && let Some(first) = self.first_fill
            {
                self.fills.from = self.fills.from.max(first);
            }
            self.restore_archived_history();
        }
    }

    /// Replay usually includes every old fill. A venue may have since expired some of them.
    /// Reuse a known result for a now-partial close and retain old closes it no longer returns.
    fn restore_archived_history(&mut self) {
        let Some(previous) = self.previous.take() else {
            return;
        };
        let mut archived = BTreeMap::new();
        for trip in previous.trips {
            archived
                .entry((trip.market.clone(), trip.closed))
                .or_insert_with(Vec::new)
                .push(trip);
        }
        for trip in self.trips.iter_mut().rev() {
            let key = (trip.market.clone(), trip.closed);
            if let Some(old) = archived.get_mut(&key).and_then(Vec::pop)
                && !trip.whole()
                && old.whole()
            {
                *trip = Trip {
                    number: trip.number,
                    ..old
                };
            }
        }
        for mut trip in archived.into_values().flatten() {
            trip.number = self.next_trip;
            self.next_trip += 1;
            self.trips.push(trip);
        }
        self.trips.sort_by_key(|trip| trip.closed);
        // Where replay lost coverage, retain a settled interval only with identical boundaries.
        let mut saved = previous.points.windows(2).peekable();
        let mut start = None;
        for (point, interval) in &mut self.points {
            while saved.peek().is_some_and(|pair| pair[1].0.at < point.at) {
                saved.next();
            }
            if let Some(pair) = saved.peek()
                && Some(pair[0].0.at) == start
                && pair[1].0.at == point.at
                && previous.complete
                && point.at <= self.fills.from
            {
                *interval = pair[1].1.clone();
            }
            start = Some(point.at);
        }
    }

    /// First available activity or observation, for a human-readable coverage date.
    pub fn history_from(&self) -> Timestamp {
        let first = self
            .first_fill
            .into_iter()
            .chain(self.points.first().map(|(p, _)| p.at))
            .min();
        self.fills
            .from
            .max(self.trips_from)
            .max(first.unwrap_or(self.holdings.at))
    }

    /// The interval an event belongs to; none before the opening.
    fn interval(&mut self, at: Timestamp) -> Option<&mut Interval> {
        if self.points.last().is_none_or(|(point, _)| point.at < at) {
            return Some(self.pending.entry(at).or_default());
        }
        let index = self.points.partition_point(|(point, _)| point.at < at);
        if index == 0 {
            return None;
        }
        self.points.get_mut(index).map(|(_, interval)| interval)
    }

    fn sums(&mut self, at: Timestamp, market: &Market) -> Option<&mut Sums> {
        Some(self.interval(at)?.line(market, MAX_MARKETS))
    }

    pub fn fill(&mut self, fill: &Fill) -> Result<(), Unreadable> {
        if !self.complete {
            self.fills_read = self.fills_read.saturating_add(1);
        }
        self.first_fill.get_or_insert(fill.at);
        if let Some(sums) = self.sums(fill.at, &fill.market) {
            match fill.gross {
                Some(gross) if gross.sign() > 0 => sums.gains = sums.gains.plus(gross)?,
                Some(gross) => sums.losses = sums.losses.plus(gross)?,
                None => sums.unknown = true,
            }
            match fill.fee {
                Some(fee) => sums.fees = sums.fees.plus(fee)?,
                None => sums.unknown = true,
            }
        }
        match fill.product {
            Product::Perpetual => self.trade(fill),
            Product::Spot => Ok(()),
        }
    }

    /// Follows a perpetual position through one fill.
    fn trade(&mut self, fill: &Fill) -> Result<(), Unreadable> {
        let known = self.tracked.get(&fill.market).map(|tracked| tracked.size);
        if known.is_some_and(|size| size != fill.start) {
            // Fills are missing before this one: nothing from before it can be vouched for.
            self.tracked.clear();
            self.fills.from = fill.at;
        } else if known.is_none() && fill.start == Fixed::ZERO && self.tracked.len() >= MAX_OPEN {
            self.tracked
                .retain(|_, tracked| tracked.size != Fixed::ZERO);
            if self.tracked.len() >= MAX_OPEN {
                return Err(Unreadable);
            }
        }
        let end = fill.start.plus(fill.size)?;
        let price = fill.price;
        let mut trip = match self.tracked.remove(&fill.market) {
            Some(tracked) => tracked.trip,
            // Opened before what could be read.
            None if fill.start != Fixed::ZERO => Some(self.begin(fill, fill.start, None)),
            None => None,
        };
        let opposite = fill.start.sign() * fill.size.sign() < 0;
        let closing = if opposite {
            fill.start.min_abs(fill.size)?
        } else {
            Fixed::ZERO
        };
        let opening = fill.size.abs()?.minus(closing)?;
        let fee = fill.fee.unwrap_or_default();
        // A reversal's fee is shared by what it closes and what it opens.
        let closing_fee = fee.part(closing, fill.size.abs()?)?;
        let opening_fee = fee.minus(closing_fee)?;
        let unknown = fill.fee.is_none() || fill.gross.is_none();
        if closing != Fixed::ZERO {
            let mut closed = match trip.take() {
                Some(trip) => trip,
                None => self.begin(fill, fill.start, None),
            };
            if closing == fill.start.abs()? && closed.whole() && !unknown {
                closed.before_exit = Some(closed.exit_basis(
                    closing,
                    closed.exit_value,
                    closed.gross,
                    closed.fees,
                )?);
            }
            closed.exit(closing, price, closing_fee)?;
            closed.gross = closed.gross.plus(fill.gross.unwrap_or_default())?;
            closed.liquidated |= fill.liquidated;
            closed.unknown |= unknown;
            if closing == fill.start.abs()? {
                closed.closed = Some(fill.at);
                self.trips.push(closed);
            } else {
                trip = Some(closed);
            }
        }
        if opening != Fixed::ZERO {
            let mut open = match trip.take() {
                Some(trip) => trip,
                None => self.begin(fill, fill.size, Some(fill.at)),
            };
            open.enter(opening, price, opening_fee)?;
            open.unknown |= unknown;
            trip = Some(open);
        }
        self.tracked
            .insert(fill.market.clone(), Tracked { size: end, trip });
        Ok(())
    }

    fn begin(&mut self, fill: &Fill, size: Fixed, opened: Option<Timestamp>) -> Trip {
        let number = self.next_trip;
        self.next_trip = self.next_trip.saturating_add(1);
        Trip::new(number, &fill.market, size.sign() < 0, opened)
    }

    /// Adds a payment to its interval and to the trade that was open then. Fills are read first, so
    /// that trade is known.
    pub fn funding(&mut self, funding: &Funding) -> Result<(), Unreadable> {
        let dollars = match funding.market.venue() {
            Some(venue) => self.venues.get(venue) == Some(&true),
            None => true,
        };
        let amount = dollars.then_some(funding.amount);
        if let Some(sums) = self.sums(funding.at, &funding.market) {
            match amount {
                Some(amount) => sums.funding = sums.funding.plus(amount)?,
                None => sums.unknown = true,
            }
        }
        let held = |trip: &Trip| {
            trip.market == funding.market
                && trip.opened.is_none_or(|opened| opened <= funding.at)
                && trip.closed.is_none_or(|closed| closed >= funding.at)
        };
        let open = self
            .tracked
            .get_mut(&funding.market)
            .and_then(|tracked| tracked.trip.as_mut())
            .filter(|trip| held(trip));
        let trip = match open {
            Some(trip) => Some(trip),
            None => {
                let start = self
                    .trips
                    .partition_point(|trip| trip.closed.is_some_and(|at| at < funding.at));
                self.trips[start..].iter_mut().find(|trip| held(trip))
            }
        };
        if let Some(trip) = trip {
            match amount {
                Some(amount) => trip.funding = trip.funding.plus(amount)?,
                None => trip.unknown = true,
            }
        }
        Ok(())
    }

    pub fn flow(&mut self, flow: &Flow) -> Result<(), Unreadable> {
        if let Some(interval) = self.interval(flow.at) {
            match flow.amount {
                Some(amount) => interval.flows = interval.flows.plus(amount)?,
                None => interval.flows_unknown = true,
            }
        }
        Ok(())
    }

    /// Positions the fills rebuilt that differ from the venue's. Only meaningful once caught up.
    pub fn position_differences(&self) -> usize {
        let now: BTreeMap<&Market, Fixed> = self
            .holdings
            .positions
            .iter()
            .map(|position| (&position.market, position.size))
            .collect();
        self.tracked
            .iter()
            .filter(|(market, tracked)| {
                now.get(market).copied().unwrap_or_default() != tracked.size
            })
            .count()
    }
}

/// Just after `at`, since intervals end with their point.
fn after(at: Timestamp) -> Timestamp {
    at + Timestamp::RESOLUTION
}

/// The last observation of each UTC day in the window that ends at `now`, oldest first.
fn daily(observed: &[Point], now: Timestamp) -> Vec<Point> {
    let mut last: BTreeMap<i64, Point> = BTreeMap::new();
    for point in observed {
        if point.at < HISTORY_START || point.at > now {
            continue;
        }
        let day = last.entry(point.at.day()).or_insert(*point);
        if point.at > day.at {
            *day = *point;
        }
    }
    last.into_values().collect()
}
