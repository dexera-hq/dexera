//! Market data: the instrument catalog, candle history and live candle updates.
//!
//! Routes depend on the `MarketData` port. Providers enter through adapters that return these
//! validated types: Hyperliquid's public API (`hyperliquid`) and the local mock
//! (`crate::mock::market`). `history` stores the catalog and closed candles so charts reach past
//! what a provider keeps and markets it stops listing stay readable. Prices
//! are display values for charts, rounded to the instrument's tick. They are not accounting
//! amounts: orders and portfolio records will use decimal strings. Every route requires a
//! session: market data is part of the signed-in dashboard.

pub mod history;
pub mod hyperliquid;
pub mod logo;

use std::{
    collections::{HashMap, HashSet},
    fmt,
    ops::RangeInclusive,
    time::Duration,
};

use async_trait::async_trait;
use axum::{
    Json,
    extract::{Query, State, rejection::QueryRejection},
    http::HeaderMap,
    response::Response,
};
use futures_util::{StreamExt, future, stream::BoxStream};
use serde::{Deserialize, Deserializer, Serialize, de};
use strum::VariantArray;
use utoipa::{IntoParams, ToSchema};

use crate::{
    AppState, auth,
    clock::Timestamp,
    error::{ApiError, ErrorBody, ErrorResponse},
    schema::{self, named_schema, wire_enum},
    sse,
};
use logo::LogoImage;

pub const DEFAULT_CANDLES: u32 = 300;
pub const MAX_CANDLES: u32 = 1000;
/// A stream ends after this many updates (about ten minutes at one per second); clients
/// reconnect. Bounded streams keep a forgotten tab from holding a connection forever.
pub const MAX_STREAM_UPDATES: usize = 600;
pub const STREAM_RETRY: Duration = Duration::from_secs(2);
/// How often perpetual funding settles, at multiples of it since the Unix epoch (each hour, UTC)
/// on Hyperliquid and on the simulated market. `PerpetualTicker::funding_rate` is per interval.
pub const FUNDING_INTERVAL: Duration = Duration::from_secs(60 * 60);

/// The most settlements one `MarketData::funding_history` read returns: Hyperliquid's page.
pub const FUNDING_PAGE: u32 = 500;

/// One funding settlement of a perpetual, as the provider reported it: when, and the rate for its
/// interval as a ratio (`0.0001` is 0.01%; positive, longs pay shorts).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FundingPoint {
    pub time_ms: Timestamp,
    pub rate: f64,
}

/// One read of funding settlements, oldest first, and how many of the provider's rows could not
/// be read.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FundingPage {
    pub points: Vec<FundingPoint>,
    pub invalid: usize,
}

/// The funding settlement `time` falls in: the last at or before it.
pub const fn funding_floor(time: Timestamp) -> Timestamp {
    let every = FUNDING_INTERVAL.as_millis() as i64;
    Timestamp::from_unix_ms(time.unix_ms().div_euclid(every) * every)
}

/// The first funding settlement at or after `time`.
pub const fn funding_ceil(time: Timestamp) -> Timestamp {
    let floor = funding_floor(time);
    if floor.unix_ms() == time.unix_ms() {
        floor
    } else {
        next_funding(time)
    }
}

/// The first funding settlement after `now`.
pub const fn next_funding(now: Timestamp) -> Timestamp {
    Timestamp::from_unix_ms(funding_floor(now).unix_ms() + FUNDING_INTERVAL.as_millis() as i64)
}

/// A market symbol such as `BTC-PERP` or `ETH-USDC`: base, a hyphen, then quote or `PERP`.
/// Requests that carry one are refused unless it parses.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(transparent)]
pub struct InstrumentId(String);

impl<'de> Deserialize<'de> for InstrumentId {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        Self::parse(&value).ok_or_else(|| de::Error::custom("invalid instrument id"))
    }
}

impl InstrumentId {
    /// Characters in the base. Some assets have a one letter symbol, such as `S` and `W`.
    const BASE_LEN: RangeInclusive<usize> = 1..=10;
    /// Characters in the quote.
    const QUOTE_LEN: RangeInclusive<usize> = 2..=10;
    /// Stands in for the quote in a perpetual's id.
    const PERPETUAL: &str = "PERP";

    pub fn parse(value: &str) -> Option<Self> {
        let (base, quote) = value.split_once('-')?;
        let part = |text: &str, length: RangeInclusive<usize>| {
            length.contains(&text.len())
                && text
                    .bytes()
                    .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
        };
        (part(base, Self::BASE_LEN) && part(quote, Self::QUOTE_LEN)).then(|| Self(value.to_owned()))
    }

    /// The id of `base` quoted in `quote`: `BTC-PERP` for a perpetual, `BTC-USDC` for spot.
    pub fn of(base: &str, quote: &str, kind: InstrumentKind) -> Option<Self> {
        Self::parse(&format!("{base}-{}", Self::suffix(quote, kind)))
    }

    /// The asset before the hyphen: `BTC` for `BTC-PERP` and `BTC-USDC`.
    pub fn base(&self) -> &str {
        self.0
            .split_once('-')
            .map_or(self.0.as_str(), |(base, _)| base)
    }

    /// Whether the id names a perpetual (`BTC-PERP`) or a spot market (`BTC-USDC`).
    pub fn kind(&self) -> InstrumentKind {
        match self.0.split_once('-') {
            Some((_, Self::PERPETUAL)) => InstrumentKind::Perpetual,
            _ => InstrumentKind::Spot,
        }
    }

    /// True when this is the id `of(base, quote, kind)` builds, without building it.
    pub fn is(&self, base: &str, quote: &str, kind: InstrumentKind) -> bool {
        self.0.split_once('-') == Some((base, Self::suffix(quote, kind)))
    }

    /// What follows the hyphen.
    fn suffix(quote: &str, kind: InstrumentKind) -> &str {
        match kind {
            InstrumentKind::Perpetual => Self::PERPETUAL,
            InstrumentKind::Spot => quote,
        }
    }

    /// The characters of one part, without anchors.
    fn part_pattern(length: RangeInclusive<usize>) -> String {
        format!("[A-Z0-9]{{{},{}}}", length.start(), length.end())
    }

    fn pattern() -> String {
        format!(
            "^{}-{}$",
            Self::part_pattern(Self::BASE_LEN),
            Self::part_pattern(Self::QUOTE_LEN)
        )
    }

    /// The pattern of a perpetual's id, without anchors, for patterns that list several.
    pub fn perpetual_pattern() -> String {
        format!("{}-{}", Self::part_pattern(Self::BASE_LEN), Self::PERPETUAL)
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for InstrumentId {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

named_schema!(
    InstrumentId,
    schema::string()
        .pattern(Some(InstrumentId::pattern()))
        .examples(["BTC-PERP"])
);

/// Candle width, as the contract describes it. The wire form is the `label`, such as `1h`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, VariantArray)]
#[serde(into = "&'static str", try_from = "String")]
pub enum Interval {
    OneMinute,
    FiveMinutes,
    FifteenMinutes,
    OneHour,
    FourHours,
    OneDay,
}

impl Interval {
    /// Every interval, shortest first: the variants in declaration order.
    pub const ALL: &[Self] = Self::VARIANTS;

    pub const fn seconds(self) -> i64 {
        match self {
            Self::OneMinute => 60,
            Self::FiveMinutes => 5 * 60,
            Self::FifteenMinutes => 15 * 60,
            Self::OneHour => 60 * 60,
            Self::FourHours => 4 * 60 * 60,
            Self::OneDay => 24 * 60 * 60,
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::OneMinute => "1m",
            Self::FiveMinutes => "5m",
            Self::FifteenMinutes => "15m",
            Self::OneHour => "1h",
            Self::FourHours => "4h",
            Self::OneDay => "1d",
        }
    }

    pub fn parse(label: &str) -> Option<Self> {
        Self::ALL
            .iter()
            .copied()
            .find(|interval| interval.label() == label)
    }

    /// The width in milliseconds, the unit of candle times.
    pub const fn millis(self) -> i64 {
        self.seconds() * 1000
    }

    /// The open time of the candle that contains `time_ms`.
    pub const fn open_of(self, time_ms: i64) -> i64 {
        time_ms.div_euclid(self.millis()) * self.millis()
    }
}

impl From<Interval> for &'static str {
    fn from(interval: Interval) -> Self {
        interval.label()
    }
}

impl TryFrom<String> for Interval {
    type Error = &'static str;

    fn try_from(label: String) -> Result<Self, Self::Error> {
        Self::parse(&label).ok_or("unknown interval")
    }
}

named_schema!(
    Interval,
    schema::string()
        .description(Some(
            "Candle width. Candles open on multiples of the width since the Unix epoch (UTC)."
        ))
        .enum_values(Some(Interval::ALL.iter().map(|interval| interval.label())))
);

wire_enum!(InstrumentKind {
    Spot = "spot",
    Perpetual = "perpetual",
});

/// Where market data came from. Every response names it so the interface can say so.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum DataSource {
    /// Generated by the local mock provider. Not real market prices.
    Simulated,
    /// Read from Hyperliquid's public API: real prices of its perpetual and spot markets.
    Hyperliquid,
}

#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct Instrument {
    pub id: InstrumentId,
    /// Asset being priced, such as `BTC`.
    pub base: String,
    /// The base asset's name, such as `Bitcoin`.
    pub name: String,
    /// Asset prices are quoted in, such as `USDC`.
    pub quote: String,
    pub kind: InstrumentKind,
    /// Digits after the decimal point in prices.
    #[schema(minimum = 0, maximum = 8)]
    pub price_decimals: u8,
    /// Where the instrument trades, such as an exchange's name.
    pub venue: String,
}

/// One OHLCV bar. `volume` is in the base asset.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, ToSchema)]
pub struct Candle {
    /// Open time.
    pub time_ms: Timestamp,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    #[schema(minimum = 0)]
    pub volume: f64,
}

/// A perpetual's contract statistics at the ticker's `time_ms`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, ToSchema)]
pub struct PerpetualTicker {
    /// Mark price, which margin and liquidations use.
    #[schema(exclusive_minimum = 0)]
    pub mark: f64,
    /// The venue's index price, from spot markets.
    #[schema(exclusive_minimum = 0)]
    pub oracle: f64,
    /// Funding rate for one funding interval (`funding_interval_seconds` in the limits), as a
    /// ratio: `0.0001` is 0.01%. Positive means longs pay shorts; negative, shorts pay longs.
    pub funding_rate: f64,
    /// When the next funding settles.
    pub next_funding_ms: Timestamp,
    /// Open interest in USD, valued at the mark price.
    #[schema(minimum = 0)]
    pub open_interest: f64,
    /// The most leverage the venue allows, such as `40` for 40x; absent when it does not say.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(minimum = 1)]
    pub max_leverage: Option<u32>,
}

/// Rolling 24 hour statistics at `time_ms`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, ToSchema)]
pub struct Ticker {
    pub time_ms: Timestamp,
    pub last: f64,
    /// Price 24 hours before `time_ms`.
    pub open_24h: f64,
    pub high_24h: f64,
    pub low_24h: f64,
    #[schema(minimum = 0)]
    pub volume_24h: f64,
    /// A perpetual's contract statistics. Absent on spot markets, and on a perpetual while the
    /// venue does not report them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub perpetual: Option<PerpetualTicker>,
}

impl Ticker {
    /// The change over the last 24 hours as a ratio, 0.05 for 5%.
    pub fn change_24h(&self) -> f64 {
        self.last / self.open_24h - 1.0
    }
}

/// A market's latest price and its price 24 hours earlier: a ticker without the day's range,
/// which costs providers more to read.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LastPrice {
    pub time_ms: Timestamp,
    pub last: f64,
    /// Price 24 hours before `time_ms`.
    pub open_24h: f64,
}

impl LastPrice {
    /// The change over the last 24 hours as a ratio, 0.05 for 5%.
    pub fn change_24h(&self) -> f64 {
        self.last / self.open_24h - 1.0
    }
}

impl From<Ticker> for LastPrice {
    fn from(ticker: Ticker) -> Self {
        Self {
            time_ms: ticker.time_ms,
            last: ticker.last,
            open_24h: ticker.open_24h,
        }
    }
}

/// Each of `ids` once, in no particular order.
pub fn distinct<'a>(ids: impl IntoIterator<Item = &'a InstrumentId>) -> Vec<InstrumentId> {
    ids.into_iter()
        .collect::<HashSet<_>>()
        .into_iter()
        .cloned()
        .collect()
}

/// What the alert job reads of the markets it watches (`MarketData::quotes`).
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Quotes {
    /// The last price of each market asked for its price.
    pub prices: HashMap<InstrumentId, f64>,
    /// The ticker of each market asked for one. Its day range may be the last price alone.
    pub tickers: HashMap<InstrumentId, Ticker>,
}

impl Quotes {
    pub fn is_empty(&self) -> bool {
        self.prices.is_empty() && self.tickers.is_empty()
    }
}

/// A live update: the forming candle, the candle that just closed (once per interval), and
/// the ticker.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct MarketUpdate {
    /// The previous candle's final values, sent once when a new candle opens.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub closed: Option<Candle>,
    /// The forming candle. Replaces any candle with the same `time_ms`.
    pub candle: Candle,
    pub ticker: Ticker,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct InstrumentList {
    /// The markets the terminal lists, in catalog order.
    pub instruments: Vec<Instrument>,
    /// Markets Dexera no longer lists: the venue delisted them, or a spot market's volume stayed
    /// low for a week. Their stored candles can still be read; they have no ticker or live
    /// updates. Listed for naming alerts and history.
    pub delisted: Vec<Instrument>,
    pub source: DataSource,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CandleSeries {
    pub instrument: InstrumentId,
    pub interval: Interval,
    /// Oldest first. The last candle may still be forming.
    // Utoipa takes literal limits; a test holds them to the constants.
    #[schema(max_items = 1000)]
    pub candles: Vec<Candle>,
    pub source: DataSource,
}

/// One server-sent event of `GET /v1/market/stream`.
#[derive(Debug, Serialize, ToSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum MarketEvent {
    Update(MarketUpdate),
    /// The provider failed; the stream ends after this event.
    Error {
        error: ErrorBody,
    },
}

/// A provider could not answer. Adapters log the cause; callers see an outage.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProviderError;

#[async_trait]
pub trait MarketData: Send + Sync {
    fn source(&self) -> DataSource;

    /// The listed instruments, in catalog order.
    async fn instruments(&self) -> Result<Vec<Instrument>, ProviderError>;

    /// Instruments no longer listed whose history is still stored.
    async fn delisted(&self) -> Result<Vec<Instrument>, ProviderError> {
        Ok(Vec::new())
    }

    /// A listed instrument.
    async fn instrument(&self, id: &InstrumentId) -> Result<Option<Instrument>, ProviderError> {
        Ok(self
            .instruments()
            .await?
            .into_iter()
            .find(|instrument| &instrument.id == id))
    }

    /// Up to `limit` candles that open before `before` (default: now), oldest first.
    /// `None` when the instrument is neither listed nor delisted with stored history.
    async fn candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        before: Option<Timestamp>,
        limit: u32,
    ) -> Result<Option<Vec<Candle>>, ProviderError>;

    async fn ticker(&self, id: &InstrumentId) -> Result<Option<Ticker>, ProviderError>;

    /// The funding settlements of a listed perpetual from `start` to `end`, both included, oldest
    /// first, at most `FUNDING_PAGE`. None when it is not a listed perpetual, or the provider has
    /// no funding history.
    async fn funding_history(
        &self,
        id: &InstrumentId,
        start: Timestamp,
        end: Timestamp,
    ) -> Result<Option<FundingPage>, ProviderError>;

    /// The ticker of each of `ids` that is listed and could be read. One market's failure leaves
    /// out only that market.
    async fn tickers(&self, ids: &[InstrumentId]) -> HashMap<InstrumentId, Ticker> {
        future::join_all(ids.iter().map(|id| async move {
            // The adapter logs its own failures.
            let ticker = self.ticker(id).await.ok().flatten()?;
            Some((id.clone(), ticker))
        }))
        .await
        .into_iter()
        .flatten()
        .collect()
    }

    /// What the alert job evaluates: the last price of each of `prices` and the ticker of each
    /// of `tickers` that is listed and could be read. One market's failure leaves out only that
    /// market. Adapters override it to read no more than that takes, once a minute: alerts watch
    /// no part of the 24 hour range, and a price needs no statistics.
    async fn quotes(&self, prices: &[InstrumentId], tickers: &[InstrumentId]) -> Quotes {
        let read = self.tickers(&distinct(prices.iter().chain(tickers))).await;
        Quotes {
            prices: prices
                .iter()
                .filter_map(|id| Some((id.clone(), read.get(id)?.last)))
                .collect(),
            tickers: tickers
                .iter()
                .filter_map(|id| Some((id.clone(), *read.get(id)?)))
                .collect(),
        }
    }

    /// The latest price of each of `ids` that is listed and could be read, like `tickers` but
    /// without the 24 hour range. Adapters override it when that range costs a request.
    async fn last_prices(&self, ids: &[InstrumentId]) -> HashMap<InstrumentId, LastPrice> {
        self.tickers(ids)
            .await
            .into_iter()
            .map(|(id, ticker)| (id, ticker.into()))
            .collect()
    }

    /// The logo of a listed or delisted instrument, or None when the provider has none that is
    /// certainly that instrument's: a wrong logo is worse than none.
    async fn logo(&self, _id: &InstrumentId) -> Result<Option<LogoImage>, ProviderError> {
        Ok(None)
    }

    /// Live updates for a known instrument, starting immediately. Unbounded; routes limit it.
    fn updates(
        &self,
        id: &InstrumentId,
        interval: Interval,
    ) -> BoxStream<'static, Result<MarketUpdate, ProviderError>>;
}

impl From<ProviderError> for ApiError {
    fn from(_: ProviderError) -> Self {
        tracing::error!("market_data_failed");
        Self::MarketDataUnavailable
    }
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct CandleQuery {
    instrument: InstrumentId,
    interval: Interval,
    /// Number of candles.
    // Utoipa takes literal limits; a test holds them to the constants.
    #[param(minimum = 1, maximum = 1000, default = json!(DEFAULT_CANDLES))]
    limit: Option<u32>,
    /// Only candles that open before this time, to page back through history.
    before_ms: Option<Timestamp>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct StreamQuery {
    instrument: InstrumentId,
    interval: Interval,
}

/// Lists the instruments the terminal can chart.
#[utoipa::path(
    get,
    path = "/v1/market/instruments",
    tag = "market",
    security(("session" = [])),
    responses(
        (status = 200, description = "The instrument catalog", body = InstrumentList),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "No market data provider is available", body = ErrorResponse)
    )
)]
pub async fn list_instruments(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<InstrumentList>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let market = state.market()?;
    let (instruments, delisted) = future::try_join(market.instruments(), market.delisted()).await?;
    Ok(Json(InstrumentList {
        instruments,
        delisted,
        source: market.source(),
    }))
}

/// Returns candle history, oldest first. The last candle may still be forming. A delisted
/// instrument returns its stored candles.
#[utoipa::path(
    get,
    path = "/v1/market/candles",
    tag = "market",
    security(("session" = [])),
    params(CandleQuery),
    responses(
        (status = 200, description = "Candles for the instrument and interval", body = CandleSeries),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 404, description = "Unknown instrument, listed or delisted", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "No market data provider is available", body = ErrorResponse)
    )
)]
pub async fn candles(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<CandleQuery>, QueryRejection>,
) -> Result<Json<CandleSeries>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let limit = query.limit.unwrap_or(DEFAULT_CANDLES);
    if !(1..=MAX_CANDLES).contains(&limit) {
        return Err(ApiError::InvalidRequest);
    }
    let market = state.market()?;
    let candles = market
        .candles(&query.instrument, query.interval, query.before_ms, limit)
        .await?
        .ok_or(ApiError::UnknownInstrument)?;
    Ok(Json(CandleSeries {
        instrument: query.instrument,
        interval: query.interval,
        candles,
        source: market.source(),
    }))
}

/// Streams live updates as server-sent events: the forming candle and ticker about once a
/// second. The stream ends after ten minutes or on a provider error; clients reconnect.
#[utoipa::path(
    get,
    path = "/v1/market/stream",
    tag = "market",
    security(("session" = [])),
    params(StreamQuery),
    responses(
        (status = 200, description = "An event stream; each `data:` line is one MarketEvent", body = MarketEvent, content_type = "text/event-stream"),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 404, description = "Unknown instrument", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "No market data provider is available", body = ErrorResponse)
    )
)]
pub async fn stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<StreamQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let market = state.market()?;
    market
        .instrument(&query.instrument)
        .await?
        .ok_or(ApiError::UnknownInstrument)?;
    let events = market
        .updates(&query.instrument, query.interval)
        .take(MAX_STREAM_UPDATES)
        .scan(false, |ended, update| {
            if *ended {
                return future::ready(None);
            }
            let event = match update {
                Ok(update) => MarketEvent::Update(update),
                Err(error) => {
                    *ended = true;
                    MarketEvent::Error {
                        error: ApiError::from(error).body(),
                    }
                }
            };
            future::ready(Some(event))
        });
    Ok(sse::response(events, STREAM_RETRY))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn instrument_ids_are_base_and_quote() {
        for valid in [
            "BTC-PERP",
            "ETH-USDC",
            "1INCH-USDT",
            "S-PERP",
            "W-PERP",
            "0-USDC",
            "ABCDEFGHIJ-ABCDEFGHIJ",
        ] {
            assert_eq!(InstrumentId::parse(valid).unwrap().as_str(), valid);
        }
        for invalid in [
            "btc-perp",
            "BTC",
            "s-PERP",
            "-PERP",
            "-",
            " -PERP",
            " S-PERP",
            "S-PERP\n",
            "S",
            "S-",
            "S-P",
            "S--PERP",
            "S_-PERP",
            "É-PERP",
            "ABCDEFGHIJK-PERP",
            "BTC-ABCDEFGHIJK",
            "BTC-PERP-X",
            "BTC_PERP",
            "",
            "BTC-",
        ] {
            assert!(InstrumentId::parse(invalid).is_none(), "{invalid}");
        }
        assert_eq!(
            InstrumentId::pattern(),
            "^[A-Z0-9]{1,10}-[A-Z0-9]{2,10}$",
            "the contract states what parse accepts"
        );
    }

    #[test]
    fn instrument_ids_name_the_quote_or_the_perpetual() {
        let id = |kind| InstrumentId::of("BTC", "USDC", kind).unwrap();
        assert_eq!(id(InstrumentKind::Perpetual).as_str(), "BTC-PERP");
        assert_eq!(id(InstrumentKind::Spot).as_str(), "BTC-USDC");
        assert_eq!(InstrumentId::of("b", "USDC", InstrumentKind::Spot), None);
        let perpetual = id(InstrumentKind::Perpetual);
        assert!(perpetual.is("BTC", "USDC", InstrumentKind::Perpetual));
        assert!(!perpetual.is("BTC", "USDC", InstrumentKind::Spot));
        assert!(!perpetual.is("ETH", "USDC", InstrumentKind::Perpetual));
    }

    #[test]
    fn intervals_are_ascending_and_travel_as_their_labels() {
        assert!(
            Interval::ALL
                .windows(2)
                .all(|pair| pair[0].seconds() < pair[1].seconds())
        );
        for &interval in Interval::ALL {
            let json = serde_json::to_value(interval).unwrap();
            assert_eq!(json, interval.label());
            assert_eq!(serde_json::from_value::<Interval>(json).unwrap(), interval);
        }
        assert!(serde_json::from_str::<Interval>("\"2h\"").is_err());
        assert_eq!(Interval::parse("4h"), Some(Interval::FourHours));
        assert_eq!(Interval::parse("2h"), None);
    }

    #[test]
    fn candles_open_on_multiples_of_their_width() {
        let hour = Interval::OneHour;
        assert_eq!(hour.millis(), 3_600_000);
        assert_eq!(hour.open_of(7_199_999), 3_600_000);
        assert_eq!(hour.open_of(7_200_000), 7_200_000);
        // Before the epoch, the candle still opens at or before the time.
        assert_eq!(hour.open_of(-1), -3_600_000);
    }

    /// Utoipa needs literal limits, so the contract is checked against the constants here.
    #[test]
    fn the_contract_states_the_candle_limits() {
        let document = serde_json::to_value(crate::openapi()).unwrap();
        let series = &document["components"]["schemas"]["CandleSeries"]["properties"];
        assert_eq!(series["candles"]["maxItems"], MAX_CANDLES);
        let parameters = document["paths"]["/v1/market/candles"]["get"]["parameters"]
            .as_array()
            .unwrap();
        let limit = parameters
            .iter()
            .find(|parameter| parameter["name"] == "limit")
            .unwrap();
        assert_eq!(limit["schema"]["minimum"], 1);
        assert_eq!(limit["schema"]["maximum"], MAX_CANDLES);
        assert_eq!(limit["schema"]["default"], DEFAULT_CANDLES);
    }
}
