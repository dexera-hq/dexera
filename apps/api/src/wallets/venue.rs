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
    ledger::{Balance, Fill, Flow, Funding, Holdings, Point, Position, Product, Stream},
    ownership::WalletAddress,
    units::{Fixed, Unreadable},
};
use crate::clock::Timestamp;

/// A page this long may have more behind it. The venue answers 500 or 2,000 depending on what is
/// asked; assuming the smaller costs one more request.
const FULL_PAGE: usize = 500;
/// The most any page holds.
const MAX_PAGE: usize = 2_000;
/// Replies past this are refused unread.
pub const MAX_REPLY_BYTES: usize = 4 * 1024 * 1024;
const MAX_POSITIONS: usize = 256;
const MAX_BALANCES: usize = 100;
/// Builder-deployed exchanges read for one wallet.
pub const MAX_VENUES: usize = 5;
/// Spot names change with listings.
const SPOT_NAMES_TTL: Duration = Duration::from_secs(60 * 60);
/// Weight an isolate spends on wallets a minute, of the 1,200 its address shares with market data.
pub const WEIGHT_PER_MINUTE: u32 = 400;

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
    /// Local development only: nothing it answers about `address` is anyone's.
    fn simulated(&self, address: &WalletAddress) -> bool;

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
    per_minute: u32,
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
struct RawFunding<'a> {
    #[serde(borrow)]
    coin: Text<'a>,
    #[serde(borrow)]
    usdc: Text<'a>,
}

/// Every kind of ledger update, with the fields any of them has.
#[derive(Deserialize)]
struct RawFlow<'a> {
    #[serde(rename = "type", borrow)]
    kind: Text<'a>,
    #[serde(default, borrow)]
    usdc: Option<Text<'a>>,
    #[serde(rename = "usdcValue", default, borrow)]
    value: Option<Text<'a>>,
    #[serde(default, borrow)]
    user: Option<Text<'a>>,
    #[serde(default, borrow)]
    destination: Option<Text<'a>>,
}

#[derive(Deserialize)]
struct RawHistory {
    #[serde(rename = "accountValueHistory")]
    equity: Vec<(i64, String)>,
    #[serde(rename = "pnlHistory")]
    pnl: Vec<(i64, String)>,
}

#[derive(Deserialize)]
struct RawPerpetuals {
    #[serde(rename = "assetPositions")]
    positions: Vec<RawAssetPosition>,
}

#[derive(Deserialize)]
struct RawAssetPosition {
    position: RawPosition,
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
    leverage: RawLeverage,
    #[serde(default)]
    liquidation_px: Option<String>,
    margin_used: String,
    cum_funding: RawCumFunding,
}

#[derive(Deserialize)]
struct RawLeverage {
    value: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCumFunding {
    since_open: String,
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

/// A perpetual as Dexera names it. Builder-deployed ones keep their exchange's prefix.
fn perpetual(coin: &str) -> Result<String, Unreadable> {
    let coin = name(coin)?;
    Ok(match coin.split_once(':') {
        Some((venue, symbol)) => format!("{venue}:{}-PERP", symbol.to_ascii_uppercase()),
        None => format!("{}-PERP", coin.to_ascii_uppercase()),
    })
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
            per_minute: WEIGHT_PER_MINUTE,
            spent: Mutex::default(),
            spot: Mutex::default(),
        }
    }

    /// Over a simulated venue, which no address shares a budget at.
    pub fn simulated(transport: Arc<dyn VenueTransport>) -> Self {
        Self {
            per_minute: u32::MAX,
            ..Self::new(transport)
        }
    }

    /// Takes `weight` of this isolate's budget for the minute.
    fn spend(&self, weight: u32, now: Timestamp) -> Result<(), VenueError> {
        const MINUTE_MS: i64 = 60_000;
        let minute = now.unix_ms().div_euclid(MINUTE_MS);
        let mut spent = self.spent.lock().unwrap_or_else(PoisonError::into_inner);
        if spent.minute != minute {
            *spent = Spent { minute, weight: 0 };
        }
        if spent.weight.saturating_add(weight) > self.per_minute {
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
        if spent.minute == now.unix_ms().div_euclid(60_000) {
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

    async fn positions(
        &self,
        address: &WalletAddress,
        venue: &str,
        now: Timestamp,
    ) -> Result<Vec<Position>, VenueError> {
        let request =
            json!({ "type": "clearinghouseState", "user": address.as_str(), "dex": venue });
        let body = self.read(2, request, now).await?;
        let state: RawPerpetuals = parsed(&body)?;
        let mut positions = Vec::new();
        for RawAssetPosition { position } in state.positions {
            positions.push(Position {
                market: perpetual(&position.coin)?,
                size: Fixed::parse(&position.szi)?,
                entry_price: optional(position.entry_px.as_deref())?,
                value: Fixed::parse(&position.position_value)?,
                unrealized: Fixed::parse(&position.unrealized_pnl)?,
                leverage: position.leverage.value,
                liquidation_price: optional(position.liquidation_px.as_deref())?,
                margin: Fixed::parse(&position.margin_used)?,
                // The venue counts what the position paid.
                funding: Fixed::parse(&position.cum_funding.since_open)?.negated()?,
            });
        }
        Ok(positions)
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

    async fn page<T>(
        &self,
        kind: &'static str,
        address: &WalletAddress,
        (stream, until): (Stream, Timestamp),
        now: Timestamp,
        read: impl Fn(&str) -> Result<Vec<(Timestamp, T)>, VenueError>,
    ) -> Result<Page<T>, VenueError> {
        let request = json!({
            "type": kind,
            "user": address.as_str(),
            "startTime": stream.next.unix_ms(),
            "endTime": until.unix_ms() - 1,
        });
        let body = self.read(20, request, now).await?;
        let events = read(&body)?;
        self.charge(events.len(), now);
        let ordered = events.windows(2).all(|pair| pair[0].0 <= pair[1].0);
        let inside = events
            .iter()
            .all(|(at, _)| *at >= stream.next && *at < until);
        if events.len() > MAX_PAGE || !ordered || !inside {
            tracing::error!(kind, "wallet_venue_inconsistent");
            return Err(VenueError::Unavailable);
        }
        // A full page may end within a millisecond that has more, so that one is read again.
        let next = match events.last() {
            Some((last, _)) if events.len() >= FULL_PAGE => *last,
            _ => until,
        };
        if next <= stream.next {
            tracing::error!(kind, "wallet_venue_stuck");
            return Err(VenueError::Unavailable);
        }
        Ok(Page {
            events: events
                .into_iter()
                .filter(|(at, _)| *at < next)
                .map(|(_, event)| event)
                .collect(),
            next,
            venues: Vec::new(),
        })
    }
}

fn optional(value: Option<&str>) -> Result<Option<Fixed>, Unreadable> {
    value.map(Fixed::parse).transpose()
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
        let market = match pair {
            Some(pair) => format!("{}-{}", pair.base, if dollars { USDC } else { "SPOT" }),
            None => name(&raw.coin)?.to_owned(),
        };
        (Product::Spot, market, dollars, fee)
    } else if is_outcome(&raw.coin) {
        (Product::Spot, "Outcomes".to_owned(), false, None)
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
fn flow(raw: &RawFlow<'_>, address: &WalletAddress) -> Result<Option<Option<Fixed>>, Unreadable> {
    let is_self = |user: &Option<Text<'_>>| {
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
    fn simulated(&self, _address: &WalletAddress) -> bool {
        self.per_minute == u32::MAX
    }

    async fn snapshot(
        &self,
        address: &WalletAddress,
        venues: &[&str],
        now: Timestamp,
    ) -> Result<Snapshot, VenueError> {
        let balances = self.balances(address, now).await?;
        // The next two only add context, so a failure leaves them unknown rather than failing all.
        let request = json!({ "type": "userVaultEquities", "user": address.as_str() });
        let vaults = match self.read(20, request, now).await {
            Ok(body) => parsed::<Vec<RawVault>>(&body).ok().and_then(|vaults| {
                vaults
                    .iter()
                    .try_fold(Fixed::ZERO, |sum, vault| {
                        sum.plus(Fixed::parse(&vault.equity)?)
                    })
                    .ok()
            }),
            Err(_) => None,
        };
        let request = json!({ "type": "subAccounts", "user": address.as_str() });
        let sub_accounts = match self.read(20, request, now).await {
            Ok(body) => parsed::<Option<Vec<serde::de::IgnoredAny>>>(&body)
                .ok()
                .map(|list| u32::try_from(list.map_or(0, |list| list.len())).unwrap_or(u32::MAX)),
            Err(_) => None,
        };
        // These last and together, so positions and account value are of the same moment.
        let mut positions = self.positions(address, "", now).await?;
        for venue in venues.iter().copied().take(MAX_VENUES) {
            positions.extend(self.positions(address, venue, now).await?);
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
                lifetime_pnl: points.last().map_or(Fixed::ZERO, |point| point.pnl),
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
        let request = json!({
            "type": "userFillsByTime",
            "user": address.as_str(),
            "startTime": stream.next.unix_ms(),
            "endTime": until.unix_ms() - 1,
        });
        // Read apart from `page`, because naming spot pairs may need one more request.
        let body = self.read(20, request, now).await?;
        let raw: Vec<RawFill<'_>> = parsed(&body)?;
        self.charge(raw.len(), now);
        let names = if raw.iter().any(|fill| is_spot(&fill.coin)) {
            Some(self.spot_names(now).await?)
        } else {
            None
        };
        let ordered = raw.windows(2).all(|pair| pair[0].time <= pair[1].time);
        let inside = raw
            .iter()
            .all(|fill| fill.time >= stream.next.unix_ms() && fill.time < until.unix_ms());
        if raw.len() > MAX_PAGE || !ordered || !inside {
            tracing::error!("wallet_fills_inconsistent");
            return Err(VenueError::Unavailable);
        }
        let next = match raw.last() {
            Some(last) if raw.len() >= FULL_PAGE => Timestamp::from_unix_ms(last.time),
            _ => until,
        };
        if next <= stream.next {
            tracing::error!("wallet_fills_stuck");
            return Err(VenueError::Unavailable);
        }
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
        self.page("userFunding", address, (stream, until), now, |body| {
            let raw: Vec<RawEvent<RawFunding<'_>>> = parsed(body)?;
            let mut events = Vec::with_capacity(raw.len());
            for event in raw {
                let at = Timestamp::from_unix_ms(event.time);
                let amount = Fixed::parse(&event.delta.usdc)?;
                events.push((
                    at,
                    Funding {
                        at,
                        market: perpetual(&event.delta.coin)?,
                        amount,
                    },
                ));
            }
            Ok(events)
        })
        .await
    }

    async fn flows(
        &self,
        address: &WalletAddress,
        stream: Stream,
        until: Timestamp,
        now: Timestamp,
    ) -> Result<Page<Flow>, VenueError> {
        let page = self
            .page(
                "userNonFundingLedgerUpdates",
                address,
                (stream, until),
                now,
                |body| {
                    let raw: Vec<RawEvent<RawFlow<'_>>> = parsed(body)?;
                    let mut events = Vec::with_capacity(raw.len());
                    for event in raw {
                        let at = Timestamp::from_unix_ms(event.time);
                        let moved = flow(&event.delta, address)?;
                        events.push((at, moved.map(|amount| Flow { at, amount })));
                    }
                    Ok(events)
                },
            )
            .await?;
        Ok(Page {
            events: page.events.into_iter().flatten().collect(),
            next: page.next,
            venues: page.venues,
        })
    }
}
