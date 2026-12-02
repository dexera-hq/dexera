//! Hyperliquid's records of an address, read through its public info API and validated. What it
//! says stays behind this adapter: everything past it is `ledger` values.

use std::{
    borrow::Cow,
    collections::HashMap,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    ledger::{
        Balance, Fill, Flow, Funding, Holdings, MAX_BALANCES, MAX_OPEN_ORDERS, MAX_POSITIONS,
        MarginSummary, OpenOrder, OrderKind, Point, Position, Product, Stream,
    },
    market::Market,
    ownership::WalletAddress,
    units::{Fixed, Unreadable},
};
use crate::{clock::Timestamp, market::DataSource};

/// A page this long may have more behind it. The venue answers 500 or 2,000 depending on what is
/// asked; assuming the smaller costs one more request.
const FULL_PAGE: usize = 500;
/// The most any page holds.
const MAX_PAGE: usize = 2_000;
/// Replies past this are refused unread.
pub const MAX_REPLY_BYTES: usize = 4 * 1024 * 1024;
/// Builder-deployed exchanges read for one wallet.
pub const MAX_VENUES: usize = 5;
/// Spot names change with listings.
const SPOT_NAMES_TTL: Duration = Duration::from_secs(60 * 60);
/// Weight an isolate spends on wallets a minute, of the 1,200 its address shares with market data.
pub const WEIGHT_PER_MINUTE: u32 = 400;
const MINUTE_MS: i64 = 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VenueError {
    /// Unreachable, refused, or an answer that makes no sense.
    Unavailable,
    /// This isolate's share of the venue's budget is spent for the minute.
    Busy { until: Timestamp },
}

impl From<Unreadable> for VenueError {
    fn from(_: Unreadable) -> Self {
        tracing::error!("wallet_venue_unreadable");
        Self::Unavailable
    }
}

/// How the adapter reaches the venue. Requests carry an address, so nothing logs them.
#[async_trait]
pub trait VenueTransport: Send + Sync {
    /// Posts `request` to the info endpoint and answers the body as text, at most
    /// `MAX_REPLY_BYTES`. Failures are logged by kind.
    async fn read(&self, request: Value) -> Result<String, VenueError>;
}

/// Part of a stream of events, oldest first: those from where it was to just before `next`.
#[derive(Debug)]
pub struct Page<T> {
    pub events: Vec<T>,
    pub next: Timestamp,
    /// Builder-deployed exchanges the events name, and whether they were paid in dollars.
    pub venues: Vec<(String, bool)>,
}

/// What a wallet holds and how it got there, at one moment.
pub struct Snapshot {
    pub points: Vec<Point>,
    pub holdings: Holdings,
}

#[async_trait]
pub trait WalletVenue: Send + Sync {
    /// Where what it answers about `address` comes from. Simulated records are nobody's.
    fn source(&self, address: &WalletAddress) -> DataSource;

    /// Positions on the main exchange and on `venues`, balances, and the venue's history of account
    /// value and P&L.
    async fn snapshot(
        &self,
        address: &WalletAddress,
        venues: &[&str],
        now: Timestamp,
    ) -> Result<Snapshot, VenueError>;

    async fn fills(
        &self,
        address: &WalletAddress,
        stream: Stream,
        until: Timestamp,
        now: Timestamp,
    ) -> Result<Page<Fill>, VenueError>;

    async fn funding(
        &self,
        address: &WalletAddress,
        stream: Stream,
        until: Timestamp,
        now: Timestamp,
    ) -> Result<Page<Funding>, VenueError>;

    async fn flows(
        &self,
        address: &WalletAddress,
        stream: Stream,
        until: Timestamp,
        now: Timestamp,
    ) -> Result<Page<Flow>, VenueError>;
}

#[derive(Default)]
struct Spent {
    minute: i64,
    weight: u32,
}

#[derive(Clone)]
struct SpotPair {
    base: String,
    /// Quoted in USDC, so its prices are dollars.
    dollars: bool,
}

struct SpotNames {
    read_at: Timestamp,
    pairs: HashMap<String, SpotPair>,
    /// The USDC pair that prices each token.
    prices: HashMap<String, String>,
}

pub struct HyperliquidWallets {
    transport: Arc<dyn VenueTransport>,
    source: DataSource,
    spent: Mutex<Spent>,
    spot: Mutex<Option<Arc<SpotNames>>>,
}

type Text<'a> = Cow<'a, str>;

#[derive(Deserialize)]
struct RawFill<'a> {
    #[serde(borrow)]
    coin: Text<'a>,
    #[serde(borrow)]
    px: Text<'a>,
    #[serde(borrow)]
    sz: Text<'a>,
    #[serde(borrow)]
    side: Text<'a>,
    time: i64,
    #[serde(rename = "startPosition", borrow)]
    start: Text<'a>,
    #[serde(rename = "closedPnl", borrow)]
    gross: Text<'a>,
    #[serde(borrow)]
    fee: Text<'a>,
    #[serde(rename = "feeToken", borrow)]
    fee_token: Text<'a>,
    #[serde(default, borrow)]
    liquidation: Option<RawLiquidation<'a>>,
}

#[derive(Deserialize)]
struct RawLiquidation<'a> {
    #[serde(rename = "liquidatedUser", default, borrow)]
    user: Option<Text<'a>>,
}

#[derive(Deserialize)]
struct RawEvent<D> {
    time: i64,
    delta: D,
}

#[derive(Deserialize)]
struct RawFunding {
    coin: String,
    usdc: String,
}

/// Every kind of ledger update, with the fields any of them has.
#[derive(Deserialize)]
struct RawFlow {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    usdc: Option<String>,
    #[serde(rename = "usdcValue", default)]
    value: Option<String>,
    #[serde(default)]
    user: Option<String>,
    #[serde(default)]
    destination: Option<String>,
}

#[derive(Deserialize)]
struct RawHistory {
    #[serde(rename = "accountValueHistory")]
    equity: Vec<(i64, String)>,
    #[serde(rename = "pnlHistory")]
    pnl: Vec<(i64, String)>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPerpetuals {
    #[serde(rename = "assetPositions")]
    positions: Vec<RawAssetPosition>,
    #[serde(default)]
    margin_summary: Option<RawMarginSummary>,
    #[serde(default)]
    withdrawable: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMarginSummary {
    account_value: String,
    total_margin_used: String,
    total_ntl_pos: String,
}

#[derive(Deserialize)]
struct RawAssetPosition {
    position: RawPosition,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLeverage {
    #[serde(rename = "type")]
    kind: String,
    value: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCumFunding {
    #[serde(default)]
    since_open: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPosition {
    coin: String,
    szi: String,
    #[serde(default)]
    entry_px: Option<String>,
    position_value: String,
    unrealized_pnl: String,
    #[serde(default)]
    liquidation_px: Option<String>,
    #[serde(default)]
    leverage: Option<RawLeverage>,
    #[serde(default)]
    margin_used: Option<String>,
    #[serde(default)]
    return_on_equity: Option<String>,
    #[serde(default)]
    cum_funding: Option<RawCumFunding>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawOpenOrder {
    coin: String,
    side: String,
    limit_px: String,
    sz: String,
    oid: u64,
    timestamp: i64,
    #[serde(default)]
    order_type: Option<String>,
    #[serde(default)]
    trigger_px: Option<String>,
    #[serde(default)]
    is_trigger: bool,
    #[serde(default)]
    reduce_only: bool,
}

#[derive(Deserialize)]
struct RawSpot {
    balances: Vec<RawBalance>,
}

#[derive(Deserialize)]
struct RawBalance {
    coin: String,
    total: String,
}

#[derive(Deserialize)]
struct RawVault {
    equity: String,
}

#[derive(Deserialize)]
struct RawSpotMeta {
    tokens: Vec<RawToken>,
    universe: Vec<RawPair>,
}

#[derive(Deserialize)]
struct RawToken {
    name: String,
    index: u32,
}

#[derive(Deserialize)]
struct RawPair {
    name: String,
    tokens: (u32, u32),
}

fn parsed<'a, T: Deserialize<'a>>(body: &'a str) -> Result<T, VenueError> {
    serde_json::from_str(body).map_err(|_| {
        tracing::error!("wallet_venue_malformed");
        VenueError::Unavailable
    })
}

/// A name people will read: letters, digits and the few marks listings use.
fn name(value: &str) -> Result<&str, Unreadable> {
    let valid = !value.is_empty()
        && value.len() <= 32
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"@#:+/._-".contains(&b));
    if valid { Ok(value) } else { Err(Unreadable) }
}

fn perpetual(coin: &str) -> Result<Market, Unreadable> {
    name(coin).map(Market::perpetual)
}

fn is_spot(coin: &str) -> bool {
    coin.starts_with('@') || coin.contains('/')
}

/// Outcome markets, which are neither and are not accounted for.
fn is_outcome(coin: &str) -> bool {
    coin.starts_with(['#', '+'])
}

const USDC: &str = "USDC";

impl HyperliquidWallets {
    pub fn new(transport: Arc<dyn VenueTransport>) -> Self {
        Self {
            transport,
            source: DataSource::Hyperliquid,
            spent: Mutex::default(),
            spot: Mutex::default(),
        }
    }

    /// Over a simulated venue, which has no budget to share.
    pub fn simulated(transport: Arc<dyn VenueTransport>) -> Self {
        Self {
            source: DataSource::Simulated,
            ..Self::new(transport)
        }
    }

    /// Takes `weight` of this isolate's budget for the minute.
    fn spend(&self, weight: u32, now: Timestamp) -> Result<(), VenueError> {
        if self.source == DataSource::Simulated {
            return Ok(());
        }
        let minute = now.unix_ms().div_euclid(MINUTE_MS);
        let mut spent = self.spent.lock().unwrap_or_else(PoisonError::into_inner);
        if spent.minute != minute {
            *spent = Spent { minute, weight: 0 };
        }
        if spent.weight.saturating_add(weight) > WEIGHT_PER_MINUTE {
            return Err(VenueError::Busy {
                until: Timestamp::from_unix_ms((minute + 1) * MINUTE_MS),
            });
        }
        spent.weight += weight;
        Ok(())
    }

    async fn read(
        &self,
        weight: u32,
        request: Value,
        now: Timestamp,
    ) -> Result<String, VenueError> {
        self.spend(weight, now)?;
        self.transport.read(request).await
    }

    /// A page's extra weight is known once it is read: one per 20 items.
    fn charge(&self, items: usize, now: Timestamp) {
        let extra = u32::try_from(items / 20).unwrap_or(u32::MAX);
        let mut spent = self.spent.lock().unwrap_or_else(PoisonError::into_inner);
        if spent.minute == now.unix_ms().div_euclid(MINUTE_MS) {
            spent.weight = spent.weight.saturating_add(extra);
        }
    }

    async fn spot_names(&self, now: Timestamp) -> Result<Arc<SpotNames>, VenueError> {
        let kept = self
            .spot
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        if let Some(names) = kept.filter(|names| names.read_at.until(now) < SPOT_NAMES_TTL) {
            return Ok(names);
        }
        let body = self.read(20, json!({ "type": "spotMeta" }), now).await?;
        let meta: RawSpotMeta = parsed(&body)?;
        let tokens: HashMap<u32, String> = meta
            .tokens
            .into_iter()
            .filter(|token| name(&token.name).is_ok())
            .map(|token| (token.index, token.name))
            .collect();
        let mut pairs = HashMap::new();
        let mut prices = HashMap::new();
        for pair in meta.universe {
            let (Some(base), Some(quote)) =
                (tokens.get(&pair.tokens.0), tokens.get(&pair.tokens.1))
            else {
                continue;
            };
            let dollars = pair.tokens.1 == 0 && quote == USDC;
            if dollars {
                prices
                    .entry(base.clone())
                    .or_insert_with(|| pair.name.clone());
            }
            pairs.insert(
                pair.name,
                SpotPair {
                    base: base.clone(),
                    dollars,
                },
            );
        }
        let names = Arc::new(SpotNames {
            read_at: now,
            pairs,
            prices,
        });
        *self.spot.lock().unwrap_or_else(PoisonError::into_inner) = Some(names.clone());
        Ok(names)
    }

    async fn clearinghouse(
        &self,
        address: &WalletAddress,
        venue: &str,
        now: Timestamp,
    ) -> Result<(Vec<Position>, Option<MarginSummary>), VenueError> {
        let request =
            json!({ "type": "clearinghouseState", "user": address.as_str(), "dex": venue });
        let body = self.read(2, request, now).await?;
        let state: RawPerpetuals = parsed(&body)?;
        let mut positions = Vec::new();
        for RawAssetPosition { position } in state.positions {
            let liquidation_price =
                optional(position.liquidation_px.as_deref())?.filter(|price| price.sign() > 0);
            let leverage = position
                .leverage
                .as_ref()
                .map(|item| item.value)
                .filter(|&value| value > 0);
            let isolated = position
                .leverage
                .as_ref()
                .is_some_and(|item| item.kind == "isolated");
            let margin_used = optional(position.margin_used.as_deref())?;
            let return_on_equity = optional(position.return_on_equity.as_deref())?;
            let funding_since_open = optional(
                position
                    .cum_funding
                    .as_ref()
                    .and_then(|funding| funding.since_open.as_deref()),
            )?;
            positions.push(Position {
                market: perpetual(&position.coin)?,
                size: Fixed::parse(&position.szi)?,
                entry_price: optional(position.entry_px.as_deref())?,
                value: Fixed::parse(&position.position_value)?,
                unrealized: Fixed::parse(&position.unrealized_pnl)?,
                liquidation_price,
                leverage,
                isolated,
                margin_used,
                return_on_equity,
                funding_since_open,
            });
        }
        let margin = match (state.margin_summary, state.withdrawable) {
            (Some(summary), Some(withdrawable)) => Some(MarginSummary {
                account_value: Fixed::parse(&summary.account_value)?,
                total_margin_used: Fixed::parse(&summary.total_margin_used)?,
                total_notional: Fixed::parse(&summary.total_ntl_pos)?,
                withdrawable: Fixed::parse(&withdrawable)?,
            }),
            _ => None,
        };
        Ok((positions, margin))
    }

    async fn open_orders(&self, address: &WalletAddress, now: Timestamp) -> Vec<OpenOrder> {
        let request = json!({ "type": "frontendOpenOrders", "user": address.as_str() });
        let Ok(body) = self.read(2, request, now).await else {
            return Vec::new();
        };
        let Ok(raw): Result<Vec<RawOpenOrder>, _> = parsed(&body) else {
            return Vec::new();
        };
        let names = if raw.iter().any(|order| is_spot(&order.coin)) {
            self.spot_names(now).await.ok()
        } else {
            None
        };
        let mut orders = Vec::new();
        for raw in raw.into_iter().take(MAX_OPEN_ORDERS) {
            if let Ok(Some(order)) = open_order(&raw, names.as_deref()) {
                orders.push(order);
            }
        }
        orders
    }

    async fn balances(
        &self,
        address: &WalletAddress,
        now: Timestamp,
    ) -> Result<Vec<Balance>, VenueError> {
        let request = json!({ "type": "spotClearinghouseState", "user": address.as_str() });
        let body = self.read(2, request, now).await?;
        let spot: RawSpot = parsed(&body)?;
        let mut held = Vec::new();
        for balance in &spot.balances {
            let total = Fixed::parse(&balance.total)?;
            // Outcome shares are listed among the balances and not accounted for.
            if total != Fixed::ZERO && !is_outcome(&balance.coin) {
                held.push((name(&balance.coin)?, total));
            }
        }
        let priced = held.iter().any(|(token, _)| *token != USDC);
        let prices = if priced {
            let names = self.spot_names(now).await?;
            let body = self.read(2, json!({ "type": "allMids" }), now).await?;
            let mids: HashMap<Cow<'_, str>, Cow<'_, str>> = parsed(&body)?;
            held.iter()
                .filter_map(|(token, _)| {
                    let mid = mids.get(names.prices.get(*token)?.as_str())?;
                    Some((*token, Fixed::parse(mid).ok()?))
                })
                .collect::<HashMap<_, _>>()
        } else {
            HashMap::new()
        };
        let mut balances = Vec::new();
        for (token, total) in held {
            balances.push(Balance {
                token: token.to_owned(),
                total,
                value: match prices.get(token) {
                    _ if token == USDC => Some(total),
                    Some(price) => Some(total.times(*price)?),
                    None => None,
                },
            });
        }
        balances.sort_by(|a, b| b.value.cmp(&a.value).then(a.token.cmp(&b.token)));
        balances.truncate(MAX_BALANCES);
        Ok(balances)
    }

    async fn points(
        &self,
        address: &WalletAddress,
        now: Timestamp,
    ) -> Result<Vec<Point>, VenueError> {
        let request = json!({ "type": "portfolio", "user": address.as_str() });
        let body = self.read(20, request, now).await?;
        let history: Vec<(String, RawHistory)> = parsed(&body)?;
        let read = |period: &str| -> Result<Vec<Point>, VenueError> {
            let Some((_, history)) = history.iter().find(|(name, _)| name == period) else {
                return Ok(Vec::new());
            };
            if history.equity.len() != history.pnl.len() || history.equity.len() > MAX_PAGE {
                return Err(VenueError::Unavailable);
            }
            let mut points = Vec::with_capacity(history.equity.len());
            for ((at, equity), (pnl_at, pnl)) in history.equity.iter().zip(&history.pnl) {
                if at != pnl_at || *at < 0 {
                    return Err(VenueError::Unavailable);
                }
                points.push(Point {
                    at: Timestamp::from_unix_ms((*at).min(now.unix_ms())),
                    equity: Fixed::parse(equity)?,
                    pnl: Fixed::parse(pnl)?,
                });
            }
            Ok(points)
        };
        let mut all = read("allTime")?;
        let lifetime = all.last().map_or(Fixed::ZERO, |point| point.pnl);
        for period in ["month", "week", "day"] {
            let points = read(period)?;
            // Each period counts its own P&L from zero; they all end at the same one.
            let Some(end) = points.last().map(|point| point.pnl) else {
                continue;
            };
            let base = lifetime.minus(end)?;
            for point in points {
                all.push(Point {
                    pnl: point.pnl.plus(base)?,
                    ..point
                });
            }
        }
        // An account that never traded has no history: nothing, rather than a zero.
        all.sort_by_key(|point| point.at);
        Ok(all)
    }

    /// Reads a page of `stream`, as text.
    async fn page(
        &self,
        kind: &'static str,
        address: &WalletAddress,
        (stream, until): (Stream, Timestamp),
        now: Timestamp,
    ) -> Result<String, VenueError> {
        let request = json!({
            "type": kind,
            "user": address.as_str(),
            "startTime": stream.next.unix_ms(),
            "endTime": until.unix_ms() - 1,
        });
        self.read(20, request, now).await
    }

    /// Checks when a page's events were, and decides where the next one starts.
    fn next(
        &self,
        kind: &'static str,
        times: &[i64],
        (stream, until): (Stream, Timestamp),
        now: Timestamp,
    ) -> Result<Timestamp, VenueError> {
        self.charge(times.len(), now);
        let window = stream.next.unix_ms()..until.unix_ms();
        if times.len() > MAX_PAGE
            || !times.is_sorted()
            || !times.iter().all(|at| window.contains(at))
        {
            tracing::error!(kind, "wallet_venue_inconsistent");
            return Err(VenueError::Unavailable);
        }
        // A full page may end within a millisecond that has more, so that one is read again.
        let next = match times.last() {
            Some(last) if times.len() >= FULL_PAGE => Timestamp::from_unix_ms(*last),
            _ => until,
        };
        if next <= stream.next {
            tracing::error!(kind, "wallet_venue_stuck");
            return Err(VenueError::Unavailable);
        }
        Ok(next)
    }

    /// A page of events that need nothing else to be understood. What `event` answers none for
    /// counts for nothing.
    async fn events<D: serde::de::DeserializeOwned, T>(
        &self,
        kind: &'static str,
        address: &WalletAddress,
        window: (Stream, Timestamp),
        now: Timestamp,
        event: impl Fn(Timestamp, &D) -> Result<Option<T>, Unreadable>,
    ) -> Result<Page<T>, VenueError> {
        let body = self.page(kind, address, window, now).await?;
        let raw: Vec<RawEvent<D>> = parsed(&body)?;
        let times: Vec<i64> = raw.iter().map(|event| event.time).collect();
        let next = self.next(kind, &times, window, now)?;
        let mut events = Vec::with_capacity(raw.len());
        for RawEvent { time, delta } in &raw {
            let at = Timestamp::from_unix_ms(*time);
            if at < next {
                events.extend(event(at, delta)?);
            }
        }
        Ok(Page {
            events,
            next,
            venues: Vec::new(),
        })
    }

    /// Context beside the figures, where a failure leaves it unknown rather than failing them all.
    async fn context<T: serde::de::DeserializeOwned>(
        &self,
        kind: &'static str,
        address: &WalletAddress,
        now: Timestamp,
    ) -> Option<T> {
        let request = json!({ "type": kind, "user": address.as_str() });
        let body = self.read(20, request, now).await.ok()?;
        parsed(&body).ok()
    }
}

fn optional(value: Option<&str>) -> Result<Option<Fixed>, Unreadable> {
    value.map(Fixed::parse).transpose()
}

fn order_kind(order_type: Option<&str>, is_trigger: bool) -> OrderKind {
    let label = order_type.unwrap_or_default();
    if label.starts_with("Take Profit") {
        OrderKind::TakeProfit
    } else if label.starts_with("Stop") || is_trigger {
        OrderKind::Stop
    } else {
        OrderKind::Limit
    }
}

fn open_order(
    raw: &RawOpenOrder,
    names: Option<&SpotNames>,
) -> Result<Option<OpenOrder>, Unreadable> {
    if is_outcome(&raw.coin) || raw.timestamp < 0 {
        return Ok(None);
    }
    let buy = match raw.side.as_str() {
        "B" => true,
        "A" => false,
        _ => return Err(Unreadable),
    };
    let size = Fixed::parse(&raw.sz)?.abs()?;
    if size.sign() <= 0 {
        return Ok(None);
    }
    let limit = Fixed::parse(&raw.limit_px)?;
    let trigger_price = raw
        .is_trigger
        .then(|| optional(raw.trigger_px.as_deref()))
        .transpose()?
        .flatten()
        .filter(|price| price.sign() > 0);
    let price = if raw.is_trigger {
        trigger_price.unwrap_or(limit)
    } else {
        limit
    };
    if price.sign() <= 0 {
        return Ok(None);
    }
    let market = if is_spot(&raw.coin) {
        let pair = names.and_then(|names| names.pairs.get(&raw.coin));
        Market::named(match pair {
            Some(pair) => format!("{}-{}", pair.base, if pair.dollars { USDC } else { "SPOT" }),
            None => name(&raw.coin)?.to_owned(),
        })
    } else {
        perpetual(&raw.coin)?
    };
    Ok(Some(OpenOrder {
        id: raw.oid,
        market,
        buy,
        price,
        trigger_price,
        size,
        kind: order_kind(raw.order_type.as_deref(), raw.is_trigger),
        reduce_only: raw.reduce_only,
        placed_at: Timestamp::from_unix_ms(raw.timestamp),
    }))
}

/// What a fill is, with its fee in dollars when that is known.
fn fill(
    raw: &RawFill<'_>,
    address: &WalletAddress,
    names: Option<&SpotNames>,
) -> Result<Fill, Unreadable> {
    let price = Fixed::parse(&raw.px)?;
    let size = Fixed::parse(&raw.sz)?;
    let size = match &*raw.side {
        "B" => size,
        "A" => size.negated()?,
        _ => return Err(Unreadable),
    };
    if price.sign() <= 0 || size.sign() == 0 || raw.time < 0 {
        return Err(Unreadable);
    }
    let gross = Fixed::parse(&raw.gross)?;
    let fee = Fixed::parse(&raw.fee)?;
    let in_dollars = &*raw.fee_token == USDC || fee == Fixed::ZERO;
    let (product, market, dollars, fee) = if is_spot(&raw.coin) {
        let pair = names.and_then(|names| names.pairs.get(&*raw.coin));
        let dollars = pair.is_some_and(|pair| pair.dollars);
        let fee = match pair {
            _ if in_dollars => Some(fee),
            // Buying takes its fee from what it bought, and the venue spreads the whole cost over
            // what is left: the fee is inside the result when that is sold, and counts once.
            Some(pair) if pair.base == *raw.fee_token && size.sign() > 0 => Some(Fixed::ZERO),
            _ => None,
        };
        let market = Market::named(match pair {
            Some(pair) => format!("{}-{}", pair.base, if dollars { USDC } else { "SPOT" }),
            None => name(&raw.coin)?.to_owned(),
        });
        (Product::Spot, market, dollars, fee)
    } else if is_outcome(&raw.coin) {
        (Product::Spot, Market::named("Outcomes"), false, None)
    } else {
        // Perpetuals are collateralized by the token their fees are taken in.
        (
            Product::Perpetual,
            perpetual(&raw.coin)?,
            in_dollars,
            in_dollars.then_some(fee),
        )
    };
    Ok(Fill {
        at: Timestamp::from_unix_ms(raw.time),
        product,
        market,
        size,
        price,
        start: Fixed::parse(&raw.start)?,
        gross: (dollars || gross == Fixed::ZERO).then_some(gross),
        fee,
        liquidated: raw
            .liquidation
            .as_ref()
            .and_then(|liquidation| liquidation.user.as_deref())
            .is_some_and(|user| user.eq_ignore_ascii_case(address.as_str())),
    })
}

/// How a ledger update moved what the account value counts. `None` is no movement: perpetuals, spot
/// and vaults are all inside it. `Some(None)` moved it by an unknown amount.
fn flow(raw: &RawFlow, address: &WalletAddress) -> Result<Option<Option<Fixed>>, Unreadable> {
    let is_self = |user: &Option<String>| {
        user.as_deref()
            .is_some_and(|user| user.eq_ignore_ascii_case(address.as_str()))
    };
    let between = |amount: Option<&str>| -> Result<Option<Option<Fixed>>, Unreadable> {
        let Some(amount) = amount else {
            return Ok(Some(None));
        };
        let amount = Fixed::parse(amount)?.abs()?;
        Ok(match (is_self(&raw.user), is_self(&raw.destination)) {
            // Between the account's own parts.
            (true, true) => None,
            (true, false) => Some(Some(amount.negated()?)),
            (false, true) => Some(Some(amount)),
            (false, false) => Some(None),
        })
    };
    match &*raw.kind {
        "deposit" => Ok(Some(optional(raw.usdc.as_deref())?)),
        "withdraw" => Ok(Some(match optional(raw.usdc.as_deref())? {
            Some(amount) => Some(amount.abs()?.negated()?),
            None => None,
        })),
        "accountClassTransfer"
        | "perpDexClassTransfer"
        | "vaultDeposit"
        | "vaultWithdraw"
        | "vaultCreate"
        | "liquidation" => Ok(None),
        "internalTransfer" | "subAccountTransfer" => between(raw.usdc.as_deref()),
        "spotTransfer" | "send" => between(raw.value.as_deref()),
        // Rewards, staking, borrowing, genesis and whatever comes next.
        _ => Ok(Some(None)),
    }
}

#[async_trait]
impl WalletVenue for HyperliquidWallets {
    fn source(&self, _address: &WalletAddress) -> DataSource {
        self.source
    }

    async fn snapshot(
        &self,
        address: &WalletAddress,
        venues: &[&str],
        now: Timestamp,
    ) -> Result<Snapshot, VenueError> {
        let balances = self.balances(address, now).await?;
        let vaults: Option<Vec<RawVault>> = self.context("userVaultEquities", address, now).await;
        let vaults = vaults.and_then(|vaults| {
            let mut sums = vaults.iter().map(|vault| Fixed::parse(&vault.equity));
            sums.try_fold(Fixed::ZERO, |sum, equity| sum.plus(equity?))
                .ok()
        });
        let sub_accounts: Option<Option<Vec<serde::de::IgnoredAny>>> =
            self.context("subAccounts", address, now).await;
        let sub_accounts = sub_accounts
            .map(|list| u32::try_from(list.unwrap_or_default().len()).unwrap_or(u32::MAX));
        let orders = self.open_orders(address, now).await;
        // These last and together, so positions and account value are of the same moment.
        let (mut positions, margin) = self.clearinghouse(address, "", now).await?;
        for venue in venues.iter().copied().take(MAX_VENUES) {
            let (more, _) = self.clearinghouse(address, venue, now).await?;
            positions.extend(more);
        }
        positions.truncate(MAX_POSITIONS);
        let points = self.points(address, now).await?;
        Ok(Snapshot {
            holdings: Holdings {
                at: now,
                positions,
                balances,
                vaults,
                sub_accounts,
                margin,
                orders,
            },
            points,
        })
    }

    async fn fills(
        &self,
        address: &WalletAddress,
        stream: Stream,
        until: Timestamp,
        now: Timestamp,
    ) -> Result<Page<Fill>, VenueError> {
        const KIND: &str = "userFillsByTime";
        let window = (stream, until);
        let body = self.page(KIND, address, window, now).await?;
        let raw: Vec<RawFill<'_>> = parsed(&body)?;
        let times: Vec<i64> = raw.iter().map(|fill| fill.time).collect();
        let next = self.next(KIND, &times, window, now)?;
        let names = if raw.iter().any(|fill| is_spot(&fill.coin)) {
            Some(self.spot_names(now).await?)
        } else {
            None
        };
        let mut events = Vec::with_capacity(raw.len());
        let mut venues = HashMap::new();
        for raw in raw.iter().filter(|fill| fill.time < next.unix_ms()) {
            events.push(fill(raw, address, names.as_deref())?);
            if let Some((venue, _)) = raw.coin.split_once(':') {
                *venues.entry(venue.to_owned()).or_insert(true) &= &*raw.fee_token == USDC;
            }
        }
        Ok(Page {
            events,
            next,
            venues: venues.into_iter().collect(),
        })
    }

    async fn funding(
        &self,
        address: &WalletAddress,
        stream: Stream,
        until: Timestamp,
        now: Timestamp,
    ) -> Result<Page<Funding>, VenueError> {
        self.events(
            "userFunding",
            address,
            (stream, until),
            now,
            |at, raw: &RawFunding| {
                Ok(Some(Funding {
                    at,
                    market: perpetual(&raw.coin)?,
                    amount: Fixed::parse(&raw.usdc)?,
                }))
            },
        )
        .await
    }

    async fn flows(
        &self,
        address: &WalletAddress,
        stream: Stream,
        until: Timestamp,
        now: Timestamp,
    ) -> Result<Page<Flow>, VenueError> {
        self.events(
            "userNonFundingLedgerUpdates",
            address,
            (stream, until),
            now,
            |at, raw: &RawFlow| Ok(flow(raw, address)?.map(|amount| Flow { at, amount })),
        )
        .await
    }
}
