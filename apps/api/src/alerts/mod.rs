//! Alerts on market values, and the notifications they leave when they trigger.
//!
//! An alert watches one value of an instrument (its price, 24 hour change or 24 hour volume, and
//! on a perpetual its funding rate or open interest; `AlertMetric::rule` holds which markets and
//! levels each takes, and the contract exports it) and fires when the value crosses a level, crosses it in one direction, or is greater or less
//! than it. It fires once and stops, or every time at most once a minute, until an optional
//! expiration. Each trigger stores a notification (`notifications`) that copies the alert's
//! definition and the value that triggered it.
//!
//! Alerts are evaluated by the account's alert stream. It keeps the account's alerts, and every
//! second asks for one row, their version: the alerts and new notifications are read again, in one
//! round trip, only when it moved, whichever device or isolate moved it. Every second it also
//! evaluates the alerts it keeps against the tickers of the instruments they watch, and writes
//! only when a value moves to the other side of a level or an alert expires. A stream ends by
//! itself before its invocation's limits (`RHYTHM`), and the client opens the
//! next one at once, hidden tab or not. A ticker that cannot be read holds back only its own alerts, and without
//! market data the stream still sends alerts and notifications. Writes require the revision they were computed from, and a notification is stored
//! only with its write, so two open streams record a trigger once; each stream sends every
//! notification after its cursor, of every kind (chat mentions too), so every open tab hears
//! of it. Nothing evaluates while no stream is open; a durable runtime is an open decision.
//!
//! When the ingester delists a market, every running alert on it leaves a `delisted`
//! notification (`notify_delisted`); it keeps running and waits for the market to return.
//!
//! Alerts only notify. They never grant execution authority.

pub mod store;

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::Duration,
};

use axum::{
    Json,
    extract::{Path, Query, State, rejection::JsonRejection, rejection::QueryRejection},
    http::{HeaderMap, StatusCode},
    response::Response,
};
use futures_util::future;
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::{
    AppState,
    auth::{self, stream::StreamSession},
    clock::{Timer, Timestamp, days},
    error::{ApiError, ErrorBody, ErrorResponse},
    limits::Action,
    market::{
        InstrumentId, InstrumentKind, MarketData, Ticker,
        history::{CATALOG_QUERIES, Delisting},
    },
    notifications::{Notification, store::NotificationRecord},
    plan,
    schema::{self, named_schema, wire_enum},
    sse,
    store::{AccountId, AlertId, AlertVersion, NotificationId, Revision, StoreError},
};
use store::{AlertDefinition, AlertRecord, AlertStore, Restart};

/// Alerts one account may keep, running or not.
pub const MAX_ALERTS: u32 = 100;
pub const MAX_MESSAGE_CHARS: usize = 200;
/// Expirations may be set this far ahead at most.
pub const MAX_EXPIRY: Duration = days(365);
/// An alert that fires every time fires at most this often.
pub const REFIRE_INTERVAL: Duration = Duration::from_secs(60);
/// Price, volume and open interest levels: above zero and at most a trillion.
pub const AMOUNT_LEVELS: LevelRange = LevelRange {
    min: 0.0,
    exclusive_min: true,
    max: 1e12,
};
/// 24 hour change levels, in percent.
pub const CHANGE_LEVELS: LevelRange = LevelRange {
    min: -100.0,
    exclusive_min: false,
    max: 10_000.0,
};
/// Funding rate levels, in percent of one funding interval.
pub const FUNDING_LEVELS: LevelRange = LevelRange {
    min: -10.0,
    exclusive_min: false,
    max: 10.0,
};
/// Every market kind, for metrics any market has.
const ANY_MARKET: &[InstrumentKind] = &[InstrumentKind::Spot, InstrumentKind::Perpetual];
/// Notifications sent from one read at most; the next read continues after them.
pub const STREAM_BATCH: u32 = 50;

/// Requests left to what a stream's reads do not make: refreshing the provider's statistics, each
/// minute.
const OTHER_FETCHES: u32 = 10;
/// Reads one stream makes at most: each may read prices from the provider, and past the plan's
/// limit those would stop and nothing would trigger.
pub const MAX_READS: usize = (plan::FETCHES_PER_INVOCATION - OTHER_FETCHES) as usize;
/// Every read evaluates the alerts, so a quiet stream does not slow down. A read checks the
/// session, then reads the version and what changed, writes and reads what it wrote.
pub const RHYTHM: sse::Rhythm = sse::Rhythm {
    polls: MAX_READS,
    active: sse::POLL,
    quiet: sse::POLL,
    queries: 5,
};
/// A stream nothing happens on lasts this long at least.
pub const SHORTEST_STREAM: Duration = Duration::from_secs(36);
/// A stream that could read no price for this many reads in a row ends, so the next one starts
/// with fresh limits, in case those are what refused it.
pub const BLIND_READS: u32 = 10;

/// Storage behind alerts and the timer that paces their streams.
pub struct AlertServices {
    pub store: Arc<dyn AlertStore>,
    pub timer: Arc<dyn Timer>,
}

/// Storage failures are logged by the adapter and reported as an alerts outage.
fn unavailable(_: StoreError) -> ApiError {
    ApiError::AlertsUnavailable
}

wire_enum!(
    /// The value an alert watches, read from the instrument's ticker.
    AlertMetric {
        /// The last price, in the quote asset.
        Price = "price",
        /// The change over the last 24 hours, in percent.
        Change24h = "change_24h",
        /// Volume over the last 24 hours, in the base asset.
        Volume24h = "volume_24h",
        /// A perpetual's funding rate, in percent of one funding interval (an hour).
        FundingRate = "funding_rate",
        /// A perpetual's open interest, in USD at the mark price.
        OpenInterest = "open_interest",
    }
);

wire_enum!(
    /// When the watched value triggers the alert, relative to its level.
    AlertCondition {
        /// It moves from one side of the level to the other.
        Crossing = "crossing",
        /// It moves from below the level to above it.
        CrossingUp = "crossing_up",
        /// It moves from above the level to below it.
        CrossingDown = "crossing_down",
        /// It is above the level: at once if it already is, then each time it goes back above.
        Above = "above",
        /// It is below the level: at once if it already is, then each time it goes back below.
        Below = "below",
    }
);

wire_enum!(
    AlertFrequency {
        /// The alert fires once, then stops until it is restarted.
        Once = "once",
        /// The alert keeps running and fires each time, at most once a minute.
        EveryTime = "every_time",
    }
);

wire_enum!(
    AlertStatus {
        /// Armed: the alert is being evaluated.
        Active = "active",
        /// It fired once and stopped. Restarting runs it again.
        Triggered = "triggered",
        /// Its expiration passed before it stopped.
        Expired = "expired",
    }
);

wire_enum!(
    /// Where a value was last seen relative to an alert's level.
    AlertSide {
        Above = "above",
        Below = "below",
    }
);

/// The levels a metric can be compared with, whole numbers so the contract states them exactly.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LevelRange {
    pub min: f64,
    /// Whether `min` itself is refused: a price of zero means nothing.
    pub exclusive_min: bool,
    pub max: f64,
}

impl LevelRange {
    pub fn contains(self, level: f64) -> bool {
        let above_min = if self.exclusive_min {
            level > self.min
        } else {
            level >= self.min
        };
        level.is_finite() && above_min && level <= self.max
    }
}

/// Where a metric can be watched and the levels it takes: the one table the API checks requests
/// against and exports to clients (`client_rules`).
#[derive(Debug, Clone, Copy)]
pub struct MetricRule {
    pub markets: &'static [InstrumentKind],
    pub levels: LevelRange,
}

impl AlertMetric {
    pub const fn rule(self) -> MetricRule {
        match self {
            Self::Price | Self::Volume24h => MetricRule {
                markets: ANY_MARKET,
                levels: AMOUNT_LEVELS,
            },
            Self::Change24h => MetricRule {
                markets: ANY_MARKET,
                levels: CHANGE_LEVELS,
            },
            Self::FundingRate => MetricRule {
                markets: &[InstrumentKind::Perpetual],
                levels: FUNDING_LEVELS,
            },
            Self::OpenInterest => MetricRule {
                markets: &[InstrumentKind::Perpetual],
                levels: AMOUNT_LEVELS,
            },
        }
    }

    /// Whether the metric can be watched on `instrument`'s kind of market.
    pub fn watches(self, instrument: &InstrumentId) -> bool {
        self.rule().markets.contains(&instrument.kind())
    }

    /// The metric's value in a ticker, when the market reports it and it is finite.
    pub fn value(self, ticker: &Ticker) -> Option<f64> {
        let value = match self {
            Self::Price => Some(ticker.last),
            Self::Change24h => Some(ticker.change_24h() * 100.0),
            Self::Volume24h => Some(ticker.volume_24h),
            Self::FundingRate => ticker.perpetual.map(|perp| perp.funding_rate * 100.0),
            Self::OpenInterest => ticker.perpetual.map(|perp| perp.open_interest),
        }?;
        value.is_finite().then_some(value)
    }

    /// Every metric's rule, by wire name, as the contract's `x-dexera.alert_metrics`.
    pub fn client_rules() -> serde_json::Value {
        Self::ALL
            .iter()
            .map(|metric| {
                let MetricRule { markets, levels } = metric.rule();
                let rule = serde_json::json!({
                    "markets": markets.iter().map(|kind| kind.as_str()).collect::<Vec<_>>(),
                    // Whole numbers, exported as integers so the document reads back the same.
                    "min": levels.min as i64,
                    "exclusive_min": levels.exclusive_min,
                    "max": levels.max as i64,
                });
                (metric.as_str().to_owned(), rule)
            })
            .collect::<serde_json::Map<_, _>>()
            .into()
    }
}

impl AlertSide {
    /// The side of `level` that `value` is on; none when they are equal, since touching a level
    /// does not cross it.
    pub fn of(value: f64, level: f64) -> Option<Self> {
        if value > level {
            Some(Self::Above)
        } else if value < level {
            Some(Self::Below)
        } else {
            None
        }
    }
}

impl AlertCondition {
    /// Whether the alert starts from the side its value is on when it is armed. Greater and
    /// less than start from no side, so a value already past the level fires at once.
    fn starts_from_current_side(self) -> bool {
        matches!(self, Self::Crossing | Self::CrossingUp | Self::CrossingDown)
    }

    /// Whether moving from `from` to `to` triggers the alert.
    fn fires(self, from: Option<AlertSide>, to: AlertSide) -> bool {
        match self {
            Self::Crossing => from.is_some_and(|from| from != to),
            Self::CrossingUp => from == Some(AlertSide::Below) && to == AlertSide::Above,
            Self::CrossingDown => from == Some(AlertSide::Above) && to == AlertSide::Below,
            Self::Above => to == AlertSide::Above && from != Some(AlertSide::Above),
            Self::Below => to == AlertSide::Below && from != Some(AlertSide::Below),
        }
    }
}

/// What one evaluation changes about an alert.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Outcome {
    pub side: Option<AlertSide>,
    pub status: AlertStatus,
    /// The value that fired the alert, when it fired.
    pub fired: Option<f64>,
}

/// Evaluates an armed alert against its value at `now`: nothing when nothing changes, so a
/// stream writes only when a value changes side or the alert expires. An alert past its
/// expiration expires without firing. While an every-time alert cools down after firing, a move
/// that would fire it again is held back rather than recorded, so it fires once the minute is
/// up if the value is still there.
pub fn evaluate(alert: &AlertRecord, value: Option<f64>, now: Timestamp) -> Option<Outcome> {
    if alert.status != AlertStatus::Active {
        return None;
    }
    if past_expiry(alert, now) {
        return Some(Outcome {
            side: alert.side,
            status: AlertStatus::Expired,
            fired: None,
        });
    }
    let value = value?;
    let to = AlertSide::of(value, alert.definition.level).or(alert.side)?;
    if Some(to) == alert.side {
        return None;
    }
    let fired = alert.definition.condition.fires(alert.side, to);
    let cooling = alert.definition.frequency == AlertFrequency::EveryTime
        && alert
            .last_triggered_at
            .is_some_and(|at| now < at + REFIRE_INTERVAL);
    if fired && cooling {
        return None;
    }
    let stops = fired && alert.definition.frequency == AlertFrequency::Once;
    Some(Outcome {
        side: Some(to),
        status: if stops {
            AlertStatus::Triggered
        } else {
            AlertStatus::Active
        },
        fired: fired.then_some(value),
    })
}

named_schema!(
    AlertId,
    schema::string()
        .pattern(Some(schema::UUID_PATTERN))
        .examples(["5d0c2b7e-3a41-4f6b-9a2e-8c1d7f3b6e90"])
);

/// An alert as its owner sees it.
#[derive(Debug, Serialize, ToSchema)]
pub struct Alert {
    id: AlertId,
    instrument: InstrumentId,
    metric: AlertMetric,
    condition: AlertCondition,
    level: f64,
    frequency: AlertFrequency,
    #[serde(skip_serializing_if = "Option::is_none")]
    expires_at: Option<Timestamp>,
    /// The person's own words, shown when the alert triggers.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(min_length = 1, max_length = 200)]
    message: Option<String>,
    /// `expired` as soon as the expiration passes, even before a stream records it.
    status: AlertStatus,
    /// Where the value was last seen relative to the level; absent until it is seen off it.
    #[serde(skip_serializing_if = "Option::is_none")]
    side: Option<AlertSide>,
    #[schema(minimum = 0)]
    trigger_count: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_triggered_at: Option<Timestamp>,
    /// The value that last triggered the alert.
    #[serde(skip_serializing_if = "Option::is_none")]
    last_value: Option<f64>,
    created_at: Timestamp,
    updated_at: Timestamp,
}

impl Alert {
    fn new(record: AlertRecord, now: Timestamp) -> Self {
        let status = shown_status(&record, now);
        let definition = record.definition;
        Self {
            id: record.id,
            instrument: definition.instrument,
            metric: definition.metric,
            condition: definition.condition,
            level: definition.level,
            frequency: definition.frequency,
            expires_at: definition.expires_at,
            message: definition.message,
            status,
            side: record.side,
            trigger_count: record.trigger_count,
            last_triggered_at: record.last_triggered_at,
            last_value: record.last_value,
            created_at: record.created_at,
            updated_at: record.updated_at,
        }
    }

    fn all(records: Vec<AlertRecord>, now: Timestamp) -> Vec<Self> {
        records
            .into_iter()
            .map(|record| Self::new(record, now))
            .collect()
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AlertList {
    /// Newest first.
    // Utoipa takes literal limits; a test holds them to the constants.
    #[schema(max_items = 100)]
    alerts: Vec<Alert>,
}

/// What an alert watches and when it fires. Creating and editing take the same fields.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct AlertRequest {
    instrument: InstrumentId,
    metric: AlertMetric,
    condition: AlertCondition,
    /// Above zero for price and volume (at most 10^12); for the 24 hour change, a percentage
    /// from -100 to 10,000.
    level: f64,
    frequency: AlertFrequency,
    /// Leave it out for an alert that never expires. At most 365 days ahead.
    #[serde(default)]
    expires_at: Option<Timestamp>,
    /// Trimmed; empty means none. One line.
    #[serde(default)]
    #[schema(max_length = 200)]
    message: Option<String>,
}

/// Alerts of the person's to act on together.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct AlertSelection {
    /// Ids repeated count once; ids of no alert of the person's are ignored.
    #[schema(min_items = 1, max_items = 100)]
    alerts: Vec<AlertId>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct AlertStreamQuery {
    /// The highest notification id already seen; left out when none was.
    after: Option<NotificationId>,
}

/// One server-sent event of `GET /v1/alerts/stream`.
#[derive(Debug, Serialize, ToSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AlertEvent {
    /// The account's alerts, newest first: sent first, then whenever any of them changes.
    Alerts {
        #[schema(max_items = 100)]
        alerts: Vec<Alert>,
    },
    /// A new notification of any kind: an alert triggered, or someone mentioned the person.
    Notification { notification: Notification },
    /// The stream is open and nothing changed.
    Heartbeat {},
    /// Reading or writing alerts or notifications failed; the stream ends after this event.
    Error { error: ErrorBody },
}

/// An alert id from a path; anything else names no alert.
fn alert_id(value: &str) -> Result<AlertId, ApiError> {
    AlertId::parse(value).ok_or(ApiError::UnknownAlert)
}

/// A custom message as stored: trimmed, one line, within the limit; none when empty.
fn alert_message(message: Option<&str>) -> Result<Option<String>, ApiError> {
    let Some(text) = message.map(str::trim).filter(|text| !text.is_empty()) else {
        return Ok(None);
    };
    if text.chars().count() > MAX_MESSAGE_CHARS || text.chars().any(char::is_control) {
        return Err(ApiError::InvalidAlertMessage);
    }
    Ok(Some(text.to_owned()))
}

/// The request's definition, checked: a metric the market has, a level the metric accepts, an expiration in the future
/// and within a year, a valid message.
fn definition(request: AlertRequest, now: Timestamp) -> Result<AlertDefinition, ApiError> {
    if !request.metric.watches(&request.instrument) {
        return Err(ApiError::UnsupportedAlertMetric);
    }
    if !request.metric.rule().levels.contains(request.level) {
        return Err(ApiError::InvalidAlertLevel);
    }
    if request
        .expires_at
        .is_some_and(|at| at <= now || at > now + MAX_EXPIRY)
    {
        return Err(ApiError::InvalidAlertExpiry);
    }
    Ok(AlertDefinition {
        message: alert_message(request.message.as_deref())?,
        instrument: request.instrument,
        metric: request.metric,
        condition: request.condition,
        level: request.level,
        frequency: request.frequency,
        expires_at: request.expires_at,
    })
}

/// The ids a selection names, each once; none or more than an account may keep is malformed.
fn selection(
    body: Result<Json<AlertSelection>, JsonRejection>,
) -> Result<HashSet<AlertId>, ApiError> {
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    if body.alerts.is_empty() || body.alerts.len() > MAX_ALERTS as usize {
        return Err(ApiError::InvalidRequest);
    }
    Ok(body.alerts.into_iter().collect())
}

/// The side an alert starts from at `ticker`: the value's for crossings (none when the value is
/// on the level), none for greater and less than.
fn starting_side(definition: &AlertDefinition, ticker: &Ticker) -> Option<AlertSide> {
    if !definition.condition.starts_from_current_side() {
        return None;
    }
    definition
        .metric
        .value(ticker)
        .and_then(|value| AlertSide::of(value, definition.level))
}

/// The side an alert is armed from (`starting_side`). Reads the ticker, so an unknown instrument
/// is refused here.
async fn arming_side(
    market: &dyn MarketData,
    definition: &AlertDefinition,
) -> Result<Option<AlertSide>, ApiError> {
    let ticker = market
        .ticker(&definition.instrument)
        .await?
        .ok_or(ApiError::UnknownInstrument)?;
    Ok(starting_side(definition, &ticker))
}

/// Whether the alert's expiration has passed: it must be edited to run again.
fn past_expiry(alert: &AlertRecord, now: Timestamp) -> bool {
    alert.definition.expires_at.is_some_and(|at| at <= now)
}

/// The status people see: an armed alert past its expiration reads as expired before a stream
/// writes it so.
fn shown_status(alert: &AlertRecord, now: Timestamp) -> AlertStatus {
    if alert.status == AlertStatus::Active && past_expiry(alert, now) {
        AlertStatus::Expired
    } else {
        alert.status
    }
}

/// The person's alert, or 404.
async fn owned_alert(
    alerts: &AlertServices,
    owner: AccountId,
    id: AlertId,
) -> Result<AlertRecord, ApiError> {
    alerts
        .store
        .alert(owner, id)
        .await
        .map_err(unavailable)?
        .ok_or(ApiError::UnknownAlert)
}

/// Lists the person's alerts, newest first.
#[utoipa::path(
    get,
    path = "/v1/alerts",
    tag = "alerts",
    security(("session" = [])),
    responses(
        (status = 200, description = "The person's alerts", body = AlertList),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Alerts are unavailable", body = ErrorResponse)
    )
)]
pub async fn list_alerts(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<AlertList>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let alerts = state.alerts()?;
    let records = alerts.store.alerts(owner).await.map_err(unavailable)?;
    Ok(Json(AlertList {
        alerts: Alert::all(records, state.services()?.clock.now()),
    }))
}

/// Creates an armed alert.
#[utoipa::path(
    post,
    path = "/v1/alerts",
    tag = "alerts",
    security(("session" = [])),
    request_body = AlertRequest,
    responses(
        (status = 201, description = "The alert was created and is running", body = Alert),
        (status = 400, description = "Malformed request, level, expiration or message", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "Unknown instrument", body = ErrorResponse),
        (status = 409, description = "The person has the most alerts allowed", body = ErrorResponse),
        (status = 503, description = "Alerts or market data are unavailable", body = ErrorResponse)
    )
)]
pub async fn create_alert(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<AlertRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<Alert>), ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    state.spend(Action::SaveAlert, owner, 1)?;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let now = state.services()?.clock.now();
    let definition = definition(body, now)?;
    let alerts = state.alerts()?;
    let side = arming_side(state.market()?.as_ref(), &definition).await?;
    let record = AlertRecord {
        id: AlertId::new(),
        owner,
        definition,
        status: AlertStatus::Active,
        side,
        trigger_count: 0,
        last_triggered_at: None,
        last_value: None,
        revision: Revision::FIRST,
        created_at: now,
        updated_at: now,
    };
    if !alerts
        .store
        .insert_alert(&record, MAX_ALERTS)
        .await
        .map_err(unavailable)?
    {
        return Err(ApiError::AlertLimitReached);
    }
    tracing::info!(
        condition = record.definition.condition.as_str(),
        "alert_created"
    );
    Ok((StatusCode::CREATED, Json(Alert::new(record, now))))
}

/// Replaces an alert's definition and arms it again, whether it was running, triggered or
/// expired. Its trigger history stays.
#[utoipa::path(
    put,
    path = "/v1/alerts/{alert}",
    tag = "alerts",
    security(("session" = [])),
    params(("alert" = AlertId, Path, description = "The alert")),
    request_body = AlertRequest,
    responses(
        (status = 200, description = "The alert as saved, running", body = Alert),
        (status = 400, description = "Malformed request, level, expiration or message", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such alert of the person's, or unknown instrument", body = ErrorResponse),
        (status = 503, description = "Alerts or market data are unavailable", body = ErrorResponse)
    )
)]
pub async fn edit_alert(
    Path(alert): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<AlertRequest>, JsonRejection>,
) -> Result<Json<Alert>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    state.spend(Action::SaveAlert, owner, 1)?;
    let id = alert_id(&alert)?;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let now = state.services()?.clock.now();
    let definition = definition(body, now)?;
    let alerts = state.alerts()?;
    // Unknown alerts are refused before the market is read.
    owned_alert(alerts, owner, id).await?;
    let side = arming_side(state.market()?.as_ref(), &definition).await?;
    // Only the definition and what arming sets are written, so a trigger a stream records
    // meanwhile keeps its place in the history.
    if !alerts
        .store
        .edit_alert(owner, id, &definition, side, now)
        .await
        .map_err(unavailable)?
    {
        return Err(ApiError::UnknownAlert);
    }
    Ok(Json(Alert::new(owned_alert(alerts, owner, id).await?, now)))
}

/// Restarts an alert that triggered or expired, from the value's current side. An alert whose
/// expiration has passed must be edited instead; a running alert is returned unchanged, and so is
/// one edited while its value was read, since the edit already armed it.
#[utoipa::path(
    post,
    path = "/v1/alerts/{alert}/restart",
    tag = "alerts",
    security(("session" = [])),
    params(("alert" = AlertId, Path, description = "The alert")),
    responses(
        (status = 200, description = "The alert, running", body = Alert),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such alert of the person's", body = ErrorResponse),
        (status = 409, description = "The alert's expiration has passed", body = ErrorResponse),
        (status = 503, description = "Alerts or market data are unavailable", body = ErrorResponse)
    )
)]
pub async fn restart_alert(
    Path(alert): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Alert>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    state.spend(Action::SaveAlert, owner, 1)?;
    let id = alert_id(&alert)?;
    let now = state.services()?.clock.now();
    let alerts = state.alerts()?;
    let current = owned_alert(alerts, owner, id).await?;
    if past_expiry(&current, now) {
        return Err(ApiError::AlertExpired);
    }
    if current.status == AlertStatus::Active {
        return Ok(Json(Alert::new(current, now)));
    }
    let restart = Restart {
        id,
        revision: current.revision,
        side: arming_side(state.market()?.as_ref(), &current.definition).await?,
    };
    alerts
        .store
        .restart_alerts(owner, &[restart], now)
        .await
        .map_err(unavailable)?;
    Ok(Json(Alert::new(owned_alert(alerts, owner, id).await?, now)))
}

/// Tells the owners of running alerts on each delisted market that it was delisted: one
/// notification per alert and delisting, however often it is called, which the alert stream
/// then sends like any other. Run by the ingester's cron, outside any request. The alerts stay
/// running and trigger again if the market is listed again.
pub async fn notify_delisted(
    store: &dyn AlertStore,
    delisted: &[Delisting],
    now: Timestamp,
) -> Result<u32, StoreError> {
    let mut stored = 0;
    for delisting in delisted {
        stored += store
            .notify_delisted(&delisting.instrument, delisting.at, now)
            .await?;
    }
    if stored > 0 {
        tracing::info!(notifications = stored, "alert_markets_delisted");
    }
    Ok(stored)
}

/// Restarts the listed alerts of the person's that triggered or expired, each from its value's
/// current side, as `POST /v1/alerts/{alert}/restart` does, in one write. Alerts whose
/// expiration has passed, alerts already running and alerts on an instrument no longer listed
/// are left as they are; ids of no alert of the person's are left out. Every value is read
/// before anything is written, so a market data outage changes nothing.
#[utoipa::path(
    post,
    path = "/v1/alerts/restart",
    tag = "alerts",
    security(("session" = [])),
    request_body = AlertSelection,
    responses(
        (status = 200, description = "Every listed alert of the person's as it now stands, newest first", body = AlertList),
        (status = 400, description = "Malformed request, no ids or too many", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Alerts or market data are unavailable", body = ErrorResponse)
    )
)]
pub async fn restart_alerts(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<AlertSelection>, JsonRejection>,
) -> Result<Json<AlertList>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    state.spend(Action::SaveAlert, owner, 1)?;
    let selected = selection(body)?;
    let now = state.services()?.clock.now();
    let alerts = state.alerts()?;
    let listed = |records: Vec<AlertRecord>| -> Vec<AlertRecord> {
        records
            .into_iter()
            .filter(|record| selected.contains(&record.id))
            .collect()
    };
    let mut current = listed(alerts.store.alerts(owner).await.map_err(unavailable)?);
    let stopped: Vec<&AlertRecord> = current
        .iter()
        .filter(|alert| alert.status != AlertStatus::Active && !past_expiry(alert, now))
        .collect();
    if !stopped.is_empty() {
        let market = state.market()?;
        let instruments: HashSet<&InstrumentId> = stopped
            .iter()
            .map(|alert| &alert.definition.instrument)
            .collect();
        // Each instrument's ticker once, all of them before any write.
        let tickers: HashMap<&InstrumentId, Option<Ticker>> =
            future::try_join_all(instruments.into_iter().map(|instrument| async move {
                Ok::<_, ApiError>((instrument, market.ticker(instrument).await?))
            }))
            .await?
            .into_iter()
            .collect();
        let restarts: Vec<Restart> = stopped
            .iter()
            .filter_map(|alert| {
                let ticker = tickers.get(&alert.definition.instrument)?.as_ref()?;
                Some(Restart {
                    id: alert.id,
                    revision: alert.revision,
                    side: starting_side(&alert.definition, ticker),
                })
            })
            .collect();
        if !restarts.is_empty() {
            alerts
                .store
                .restart_alerts(owner, &restarts, now)
                .await
                .map_err(unavailable)?;
            current = listed(alerts.store.alerts(owner).await.map_err(unavailable)?);
        }
    }
    Ok(Json(AlertList {
        alerts: Alert::all(current, now),
    }))
}

/// Deletes an alert. Its notifications stay.
#[utoipa::path(
    delete,
    path = "/v1/alerts/{alert}",
    tag = "alerts",
    security(("session" = [])),
    params(("alert" = AlertId, Path, description = "The alert")),
    responses(
        (status = 204, description = "The alert was deleted"),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such alert of the person's", body = ErrorResponse),
        (status = 503, description = "Alerts are unavailable", body = ErrorResponse)
    )
)]
pub async fn delete_alert(
    Path(alert): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let id = alert_id(&alert)?;
    if state
        .alerts()?
        .store
        .delete_alert(owner, id)
        .await
        .map_err(unavailable)?
    {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::UnknownAlert)
    }
}

/// Deletes the listed alerts of the person's at once; their notifications stay. Ids of no alert
/// of the person's are ignored.
#[utoipa::path(
    post,
    path = "/v1/alerts/delete",
    tag = "alerts",
    security(("session" = [])),
    request_body = AlertSelection,
    responses(
        (status = 204, description = "None of the listed alerts of the person's remain"),
        (status = 400, description = "Malformed request, no ids or too many", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Alerts are unavailable", body = ErrorResponse)
    )
)]
pub async fn delete_alerts(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<AlertSelection>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let ids: Vec<AlertId> = selection(body)?.into_iter().collect();
    state
        .alerts()?
        .store
        .delete_alerts(owner, &ids)
        .await
        .map_err(unavailable)?;
    Ok(StatusCode::NO_CONTENT)
}

/// What a stream needs once its request has returned.
struct StreamServices {
    store: Arc<dyn AlertStore>,
    /// None when market data is not configured: the stream still sends alerts and
    /// notifications, and armed alerts only expire.
    market: Option<Arc<dyn MarketData>>,
    session: StreamSession,
}

impl StreamServices {
    /// The ticker of each instrument an armed alert watches, read at once. An instrument whose
    /// read fails, or that is no longer listed, has none this second, so one market's outage
    /// holds back only its own alerts.
    async fn tickers(&self, alerts: &[AlertRecord]) -> HashMap<InstrumentId, Ticker> {
        let Some(market) = &self.market else {
            return HashMap::new();
        };
        let instruments: Vec<InstrumentId> = alerts
            .iter()
            .filter(|alert| alert.status == AlertStatus::Active)
            .map(|alert| alert.definition.instrument.clone())
            .collect::<HashSet<_>>()
            .into_iter()
            .collect();
        market.tickers(&instruments).await
    }
}

/// Where a stream has read up to.
struct Cursor {
    /// The highest notification id sent, if any.
    after: Option<NotificationId>,
    /// The alerts as last read, newest first.
    alerts: Vec<AlertRecord>,
    /// The version they were read at; none when they must be read whatever the version.
    version: Option<AlertVersion>,
    /// Reads in a row without any price for the armed alerts.
    blind: u32,
    /// Each alert's id, revision and shown status as last sent; none before the first read.
    sent: Option<Vec<(AlertId, Revision, AlertStatus)>>,
}

/// Evaluates the armed alerts and writes what changed. Returns whether anything was written;
/// a write lost to another stream counts, since the alert changed either way. Stops early when the
/// stream's queries run low: the rest are evaluated by the next stream, which opens at once.
async fn evaluate_all(
    services: &StreamServices,
    cursor: &mut Cursor,
    now: Timestamp,
) -> Result<bool, ApiError> {
    let tickers = services.tickers(&cursor.alerts).await;
    let armed = || {
        cursor
            .alerts
            .iter()
            .filter(|alert| alert.status == AlertStatus::Active)
    };
    let blind = services.market.is_some() && tickers.is_empty() && armed().next().is_some();
    let mut wrote = false;
    for alert in armed() {
        let value = tickers
            .get(&alert.definition.instrument)
            .and_then(|ticker| alert.definition.metric.value(ticker));
        let Some(outcome) = evaluate(alert, value, now) else {
            continue;
        };
        // Reading what was written takes the last one.
        if services.session.budget.left() <= 1 {
            break;
        }
        let fired = outcome.fired;
        let record = AlertRecord {
            status: outcome.status,
            side: outcome.side,
            trigger_count: alert.trigger_count + u32::from(fired.is_some()),
            last_triggered_at: fired.map_or(alert.last_triggered_at, |_| Some(now)),
            last_value: fired.or(alert.last_value),
            updated_at: now,
            ..alert.clone()
        };
        let notification = fired.map(|value| alert.notice(value));
        let written = services
            .session
            .query(services.store.update_alert(&record, notification.as_ref()))
            .await
            .map_err(unavailable)?;
        if written && fired.is_some() {
            tracing::info!(
                condition = alert.definition.condition.as_str(),
                "alert_triggered"
            );
        }
        wrote = true;
    }
    cursor.blind = if blind { cursor.blind + 1 } else { 0 };
    Ok(wrote)
}

/// Reads the alerts into the cursor and returns the new notifications. A full page of them may
/// leave more behind, so the next read does not go by the version.
async fn watch(
    services: &StreamServices,
    cursor: &mut Cursor,
) -> Result<Vec<NotificationRecord>, ApiError> {
    let StreamServices { store, session, .. } = services;
    let watched = session
        .query(store.watch(session.owner, cursor.after, STREAM_BATCH))
        .await
        .map_err(unavailable)?;
    let full = watched.notifications.len() >= STREAM_BATCH as usize;
    cursor.version = (!full).then_some(watched.version);
    cursor.alerts = watched.alerts;
    cursor.after = watched
        .notifications
        .iter()
        .map(|notification| Some(notification.id))
        .fold(cursor.after, Option::max);
    Ok(watched.notifications)
}

/// One read of the stream: take in what changed, evaluate, then send the alerts if they changed
/// and the new notifications. None ends the stream.
async fn read_alerts(
    services: &StreamServices,
    cursor: &mut Cursor,
) -> Result<Option<Vec<AlertEvent>>, ApiError> {
    if cursor.blind >= BLIND_READS {
        return Ok(None);
    }
    let StreamServices { store, session, .. } = services;
    let now = session.now();
    let unchanged = match cursor.version {
        Some(version) => {
            let current = session.query(store.version(session.owner)).await;
            version == current.map_err(unavailable)?
        }
        None => false,
    };
    // A quiet second costs that one row; a change reads the rest, before and after evaluating.
    let mut notifications = if unchanged {
        Vec::new()
    } else {
        watch(services, cursor).await?
    };
    if evaluate_all(services, cursor, now).await? {
        notifications.extend(watch(services, cursor).await?);
    }
    let mut events = Vec::new();
    let fingerprint: Vec<(AlertId, Revision, AlertStatus)> = cursor
        .alerts
        .iter()
        .map(|alert| (alert.id, alert.revision, shown_status(alert, now)))
        .collect();
    if cursor.sent.as_ref() != Some(&fingerprint) {
        cursor.sent = Some(fingerprint);
        events.push(AlertEvent::Alerts {
            alerts: Alert::all(cursor.alerts.clone(), now),
        });
    }
    events.extend(
        notifications
            .into_iter()
            .map(|notification| AlertEvent::Notification {
                notification: notification.into(),
            }),
    );
    Ok(Some(events))
}

/// Streams the person's alerts and notifications as server-sent events, evaluating their armed
/// alerts every second: the alerts first and whenever they change, then each notification after
/// `after`, of every kind. Notifications flow while market data is down; alerts on a market
/// that cannot be read wait for it. The stream ends by itself within a minute, on a failure, at the
/// session's expiry, or within fifteen seconds once the session ends; clients reconnect at once
/// from the last notification.
#[utoipa::path(
    get,
    path = "/v1/alerts/stream",
    tag = "alerts",
    security(("session" = [])),
    params(AlertStreamQuery),
    responses(
        (status = 200, description = "An event stream; each `data:` line is one AlertEvent", body = AlertEvent, content_type = "text/event-stream"),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Alerts are unavailable", body = ErrorResponse)
    )
)]
pub async fn alert_stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<AlertStreamQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let session = StreamSession::open(&state, &headers).await?;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let alerts = state.alerts()?;
    // Reading prices may first read the market catalog.
    session.budget.reserve(CATALOG_QUERIES);
    let pacing = session.pacing(&alerts.timer, RHYTHM);
    let checks = session.clone();
    let allowed = move || {
        let session = checks.clone();
        async move {
            session
                .active()
                .await
                .map_err(|error| unavailable(error).body())
        }
    };
    let services = Arc::new(StreamServices {
        store: alerts.store.clone(),
        market: state.market().ok().cloned(),
        session,
    });
    let read = move |mut cursor: Cursor| {
        let services = services.clone();
        async move {
            let events = read_alerts(&services, &mut cursor).await;
            (cursor, events.map_err(ApiError::body))
        }
    };
    let start = Cursor {
        after: query.after,
        alerts: Vec::new(),
        version: None,
        blind: 0,
        sent: None,
    };
    let signals = sse::Signals {
        heartbeat: || AlertEvent::Heartbeat {},
        error: |error| AlertEvent::Error { error },
    };
    let events = sse::polling(pacing, start, signals, allowed, read);
    Ok(sse::response(events, sse::POLL_RETRY))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clock::DAY;

    /// Refusals name the limits in words, so they are held to the constants here.
    #[test]
    fn refusals_state_the_limits_they_enforce() {
        let message = |error: ApiError| {
            serde_json::to_value(error.body()).unwrap()["message"]
                .as_str()
                .unwrap()
                .to_owned()
        };
        let (low, high) = (CHANGE_LEVELS.min, CHANGE_LEVELS.max as u64);
        let level = message(ApiError::InvalidAlertLevel);
        assert!(level.contains(&format!("from {low}% to ")), "{level}");
        assert!(
            level.contains(&format!("{},{:03}%", high / 1000, high % 1000)),
            "{level}"
        );
        let expiry = message(ApiError::InvalidAlertExpiry);
        let days = MAX_EXPIRY.as_secs() / DAY.as_secs();
        assert!(expiry.contains(&format!("{days} days")), "{expiry}");
        let text = message(ApiError::InvalidAlertMessage);
        assert!(
            text.contains(&format!("{MAX_MESSAGE_CHARS} characters")),
            "{text}"
        );
    }

    fn alert(condition: AlertCondition, frequency: AlertFrequency) -> AlertRecord {
        AlertRecord {
            id: AlertId::new(),
            owner: AccountId::new(),
            definition: AlertDefinition {
                instrument: InstrumentId::parse("BTC-PERP").unwrap(),
                metric: AlertMetric::Price,
                condition,
                level: 100.0,
                frequency,
                expires_at: None,
                message: None,
            },
            status: AlertStatus::Active,
            side: condition
                .starts_from_current_side()
                .then_some(AlertSide::Below),
            trigger_count: 0,
            last_triggered_at: None,
            last_value: None,
            revision: Revision::FIRST,
            created_at: Timestamp::from_unix_ms(0),
            updated_at: Timestamp::from_unix_ms(0),
        }
    }

    const NOW: Timestamp = Timestamp::from_unix_ms(1_000_000);

    fn fired(alert: &AlertRecord, value: f64) -> Option<f64> {
        evaluate(alert, Some(value), NOW).and_then(|outcome| outcome.fired)
    }

    #[test]
    fn crossings_fire_when_the_value_changes_side_in_their_direction() {
        use AlertCondition::*;
        let once = AlertFrequency::Once;
        assert_eq!(fired(&alert(Crossing, once), 101.0), Some(101.0));
        assert_eq!(fired(&alert(CrossingUp, once), 101.0), Some(101.0));
        assert_eq!(fired(&alert(CrossingDown, once), 101.0), None);
        let mut above = alert(CrossingDown, once);
        above.side = Some(AlertSide::Above);
        assert_eq!(fired(&above, 99.5), Some(99.5));
        // Touching the level is not crossing it, and staying on a side changes nothing.
        assert_eq!(evaluate(&alert(Crossing, once), Some(100.0), NOW), None);
        assert_eq!(evaluate(&alert(Crossing, once), Some(90.0), NOW), None);
    }

    #[test]
    fn a_crossing_the_other_way_moves_the_side_without_firing() {
        let mut alert = alert(AlertCondition::CrossingUp, AlertFrequency::Once);
        alert.side = Some(AlertSide::Above);
        assert_eq!(
            evaluate(&alert, Some(90.0), NOW),
            Some(Outcome {
                side: Some(AlertSide::Below),
                status: AlertStatus::Active,
                fired: None
            })
        );
    }

    #[test]
    fn greater_and_less_than_fire_at_once_when_already_past_the_level() {
        let above = alert(AlertCondition::Above, AlertFrequency::Once);
        assert_eq!(above.side, None);
        assert_eq!(fired(&above, 150.0), Some(150.0));
        let below = alert(AlertCondition::Below, AlertFrequency::Once);
        assert_eq!(fired(&below, 150.0), None);
        assert_eq!(fired(&below, 50.0), Some(50.0));
        assert_eq!(evaluate(&above, Some(100.0), NOW), None);
    }

    #[test]
    fn once_stops_and_every_time_waits_a_minute_before_firing_again() {
        let once = evaluate(
            &alert(AlertCondition::Crossing, AlertFrequency::Once),
            Some(101.0),
            NOW,
        )
        .unwrap();
        assert_eq!(once.status, AlertStatus::Triggered);
        let mut every = alert(AlertCondition::Crossing, AlertFrequency::EveryTime);
        let outcome = evaluate(&every, Some(101.0), NOW).unwrap();
        assert_eq!(outcome.status, AlertStatus::Active);
        assert_eq!(outcome.fired, Some(101.0));
        every.side = Some(AlertSide::Above);
        every.last_triggered_at = Some(NOW);
        // A cross back within the minute is held back, not lost: the side stays, so it fires
        // once the minute is up if the value is still there.
        let soon = NOW + Duration::from_secs(30);
        assert_eq!(evaluate(&every, Some(99.0), soon), None);
        let later = NOW + REFIRE_INTERVAL;
        assert_eq!(
            evaluate(&every, Some(99.0), later).unwrap().fired,
            Some(99.0)
        );
        // A move that would not fire still records its side while cooling.
        let mut above = alert(AlertCondition::Above, AlertFrequency::EveryTime);
        above.side = Some(AlertSide::Above);
        above.last_triggered_at = Some(NOW);
        let below = evaluate(&above, Some(99.0), soon).unwrap();
        assert_eq!((below.side, below.fired), (Some(AlertSide::Below), None));
        above.side = Some(AlertSide::Below);
        assert_eq!(evaluate(&above, Some(101.0), soon), None);
        assert_eq!(
            evaluate(&above, Some(101.0), later).unwrap().fired,
            Some(101.0)
        );
    }

    #[test]
    fn alerts_past_their_expiration_expire_without_firing() {
        let mut alert = alert(AlertCondition::Crossing, AlertFrequency::Once);
        alert.definition.expires_at = Some(NOW);
        let outcome = evaluate(&alert, Some(150.0), NOW).unwrap();
        assert_eq!(outcome.status, AlertStatus::Expired);
        assert_eq!(outcome.fired, None);
        alert.status = AlertStatus::Expired;
        assert_eq!(evaluate(&alert, Some(50.0), NOW), None);
    }

    fn accepts(metric: AlertMetric, level: f64) -> bool {
        metric.rule().levels.contains(level)
    }

    #[test]
    fn metrics_read_the_ticker_and_bound_their_levels() {
        let perpetual = crate::market::PerpetualTicker {
            mark: 110.2,
            oracle: 110.0,
            funding_rate: 0.000125,
            next_funding_ms: NOW + Duration::from_secs(1800),
            open_interest: 2_500_000_000.0,
            max_leverage: Some(40),
        };
        let ticker = Ticker {
            time_ms: NOW,
            last: 110.0,
            open_24h: 100.0,
            high_24h: 120.0,
            low_24h: 90.0,
            volume_24h: 5.0,
            perpetual: Some(perpetual),
        };
        assert_eq!(AlertMetric::Price.value(&ticker), Some(110.0));
        let change = AlertMetric::Change24h.value(&ticker).unwrap();
        assert!((change - 10.0).abs() < 1e-9);
        assert_eq!(AlertMetric::Volume24h.value(&ticker), Some(5.0));
        let funding = AlertMetric::FundingRate.value(&ticker).unwrap();
        assert!((funding - 0.0125).abs() < 1e-9);
        assert_eq!(
            AlertMetric::OpenInterest.value(&ticker),
            Some(2_500_000_000.0)
        );
        let spot = Ticker {
            perpetual: None,
            ..ticker
        };
        assert_eq!(AlertMetric::FundingRate.value(&spot), None);
        assert_eq!(AlertMetric::OpenInterest.value(&spot), None);
        let (perp, spot) = (
            InstrumentId::parse("BTC-PERP").unwrap(),
            InstrumentId::parse("BTC-USDC").unwrap(),
        );
        for metric in AlertMetric::ALL {
            assert!(metric.watches(&perp), "{metric:?}");
            let perpetual_only =
                matches!(metric, AlertMetric::FundingRate | AlertMetric::OpenInterest);
            assert_eq!(metric.watches(&spot), !perpetual_only, "{metric:?}");
            // The contract states each bound as the integer the API compares with.
            let levels = metric.rule().levels;
            assert!(
                levels.min.fract() == 0.0 && levels.max.fract() == 0.0,
                "{metric:?}"
            );
        }
        assert!(accepts(AlertMetric::Change24h, -5.0));
        assert!(accepts(AlertMetric::FundingRate, 0.0));
        assert!(accepts(AlertMetric::FundingRate, -0.05));
        assert!(accepts(AlertMetric::FundingRate, 10.0));
        assert!(!accepts(AlertMetric::FundingRate, 10.1));
        assert!(!accepts(AlertMetric::FundingRate, -10.1));
        assert!(accepts(AlertMetric::OpenInterest, 500_000_000.0));
        assert!(!accepts(AlertMetric::OpenInterest, 0.0));
        assert!(!accepts(AlertMetric::OpenInterest, -1.0));
        assert!(!accepts(AlertMetric::Price, -5.0));
        assert!(!accepts(AlertMetric::Price, 0.0));
        assert!(!accepts(AlertMetric::Price, f64::NAN));
        assert!(!accepts(AlertMetric::Change24h, -100.5));
        assert!(!accepts(AlertMetric::Volume24h, AMOUNT_LEVELS.max * 2.0));
    }

    #[test]
    fn messages_are_trimmed_single_lines_within_the_limit() {
        assert_eq!(alert_message(None), Ok(None));
        assert_eq!(alert_message(Some("   ")), Ok(None));
        assert_eq!(
            alert_message(Some("  Take profit ")),
            Ok(Some("Take profit".into()))
        );
        assert_eq!(
            alert_message(Some("two\nlines")),
            Err(ApiError::InvalidAlertMessage)
        );
        assert!(alert_message(Some(&"é".repeat(MAX_MESSAGE_CHARS))).is_ok());
        assert_eq!(
            alert_message(Some(&"a".repeat(MAX_MESSAGE_CHARS + 1))),
            Err(ApiError::InvalidAlertMessage)
        );
    }

    #[test]
    fn wire_names_match_serde() {
        fn check<T: Serialize + Copy>(all: &[T], name: fn(T) -> &'static str) {
            for &item in all {
                assert_eq!(serde_json::to_value(item).unwrap(), name(item));
            }
        }
        check(AlertMetric::ALL, AlertMetric::as_str);
        check(AlertCondition::ALL, AlertCondition::as_str);
        check(AlertFrequency::ALL, AlertFrequency::as_str);
        check(AlertStatus::ALL, AlertStatus::as_str);
        check(AlertSide::ALL, AlertSide::as_str);
        assert_eq!(
            AlertMetric::parse("change_24h"),
            Some(AlertMetric::Change24h)
        );
        assert_eq!(AlertMetric::parse("change24h"), None);
    }

    /// Utoipa needs literal limits, so the contract is checked against the constants here.
    #[test]
    fn the_contract_states_the_alert_limits() {
        let document = serde_json::to_value(crate::openapi()).unwrap();
        let schemas = &document["components"]["schemas"];
        assert_eq!(
            schemas["AlertList"]["properties"]["alerts"]["maxItems"],
            MAX_ALERTS
        );
        assert_eq!(
            schemas["AlertSelection"]["properties"]["alerts"]["maxItems"],
            MAX_ALERTS
        );
        for name in ["Alert", "AlertRequest", "AlertNotification"] {
            assert_eq!(
                schemas[name]["properties"]["message"]["maxLength"], MAX_MESSAGE_CHARS,
                "{name}"
            );
        }
        fn names<T: Copy>(all: &[T], name: fn(T) -> &'static str) -> serde_json::Value {
            all.iter().map(|item| name(*item)).collect()
        }
        let wire = [
            ("AlertMetric", names(AlertMetric::ALL, AlertMetric::as_str)),
            (
                "AlertCondition",
                names(AlertCondition::ALL, AlertCondition::as_str),
            ),
            (
                "AlertFrequency",
                names(AlertFrequency::ALL, AlertFrequency::as_str),
            ),
            ("AlertStatus", names(AlertStatus::ALL, AlertStatus::as_str)),
            ("AlertSide", names(AlertSide::ALL, AlertSide::as_str)),
        ];
        for (name, values) in wire {
            assert_eq!(schemas[name]["enum"], values, "{name}");
        }
        assert_eq!(
            schemas["AlertEvent"]["oneOf"]
                .as_array()
                .unwrap()
                .iter()
                .find_map(|event| event["properties"]["alerts"]["maxItems"].as_u64()),
            Some(u64::from(MAX_ALERTS))
        );
    }
}
