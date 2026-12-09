//! Alerts on market values, and the notifications they leave when they trigger.
//!
//! An alert watches one value of an instrument (its price, 24 hour change or 24 hour volume, and
//! on a perpetual its funding rate or open interest; `AlertMetric::rule` holds which markets and
//! levels each takes, and the contract exports it) and fires when the value crosses a level, crosses it in one direction, or is greater or less
//! than it. It fires once and stops, or every time at most once a minute, until an optional
//! expiration. Each trigger stores a notification (`notifications`) that copies the alert's
//! definition and the value that triggered it.
//!
//! Alerts are evaluated by a scheduled job (`job`, ADR 0023), whether or not anyone has Dexera
//! open: once a minute, every armed alert of every account, against one shared read of the tickers
//! of the markets they watch. A price alert also sees the highs and lows of the minutes since it was
//! last written, so a spike that crosses its level and comes back still fires (`evaluate_minute`); the other
//! metrics have no high or low and are evaluated at their current value. The job writes only when
//! a value moves to the other side of a level or an alert expires. Writes require the revision
//! they were computed from, and a notification is stored only with its write, so two runs record a
//! trigger once. A ticker that cannot be read holds back only its own alerts; with none at all the
//! run writes expiries alone.
//!
//! Open tabs learn of what changed with a cheap check (`alert_changes`): one row, the account's
//! alert version, which every change to its alerts and every new notification (chat mentions too)
//! moves. Only when it moved does the check read the alerts and the new notifications.
//!
//! When the ingester delists a market, every running alert on it leaves a `delisted`
//! notification (`notify_delisted`); it keeps running and waits for the market to return.
//!
//! Alerts only notify. They never grant execution authority.

pub mod job;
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
};
use futures_util::future;
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::{
    AppState, auth,
    clock::{Timestamp, days},
    error::{ApiError, ErrorResponse},
    limits::Action,
    market::{InstrumentId, InstrumentKind, MarketData, Ticker, history::Delisting},
    notifications::Notification,
    schema::{self, named_schema, wire_enum},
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
/// Notifications one check returns at most; the next check continues after them.
pub const CHECK_BATCH: u32 = 50;
/// How often a visible tab checks for changes. Alerts are evaluated once a minute, so this
/// bounds how late a chat mention shows; a hidden tab checks every `HIDDEN_CHECK`, and any tab
/// checks at once when it is shown again.
pub const VISIBLE_CHECK: Duration = Duration::from_secs(15);
/// How often a hidden tab checks, so an alert still chimes in a background tab.
pub const HIDDEN_CHECK: Duration = Duration::from_secs(60);

/// Storage behind alerts.
pub struct AlertServices {
    pub store: Arc<dyn AlertStore>,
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

/// Evaluates an armed alert against its value at `now`: nothing when nothing changes, so the
/// job writes only when a value changes side or the alert expires. An alert past its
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

/// What an alert's metric did over the minutes before a run, and what it is now.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Reading<'a> {
    /// The current value; none when the market cannot be read.
    pub value: Option<f64>,
    /// The highs and lows of the closed minutes before the run, oldest first, when the metric
    /// has them (price alone) and they were read.
    pub minutes: &'a [MinuteRange],
}

/// The highest and lowest value of one closed minute.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MinuteRange {
    /// When the minute opened.
    pub open: Timestamp,
    pub high: f64,
    pub low: f64,
}

/// The highest and lowest of `minutes` that opened at or after `since`, when there are any.
pub fn range_since(minutes: &[MinuteRange], since: Timestamp) -> Option<(f64, f64)> {
    minutes
        .iter()
        .filter(|minute| minute.open >= since)
        .fold(None, |range, minute| {
            Some(
                range.map_or((minute.high, minute.low), |(high, low): (f64, f64)| {
                    (high.max(minute.high), low.min(minute.low))
                }),
            )
        })
}

/// An alert's evaluation over a minute, ready to write: the record as it should be stored, and
/// the value that fired it, if one did.
#[derive(Debug, Clone, PartialEq)]
pub struct Evaluated {
    pub record: AlertRecord,
    pub fired: Option<f64>,
}

/// When the minutes that may still change an alert begin: the alert's side and status were last
/// written at `updated_at` (from a value seen then, or as it was armed), so only a minute that
/// opened after it happened after that value. A minute an every-time alert spent cooling down
/// after firing never fires it later.
fn unseen_since(alert: &AlertRecord) -> Timestamp {
    let mut since = alert.updated_at;
    if let Some(armed) = alert.armed_at {
        since = since.max(armed);
    }
    if alert.definition.frequency == AlertFrequency::EveryTime
        && let Some(at) = alert.last_triggered_at
    {
        since = since.max(at + REFIRE_INTERVAL);
    }
    since
}

/// Evaluates an armed alert over the minutes before `now`, with the rules of `evaluate`: first the
/// extreme on the far side of the level from where the value was last seen (the high when it was
/// below, the low when it was above), then the current value. Only the minutes that opened after
/// the alert was last written count (`unseen_since`), so the extreme came after the side it is
/// compared with and before the current value: the order is one the value really took, and a
/// spike that crossed and came back fires at its extreme, even when the run that saw it could not
/// write it. Prices from before the person armed the alert never fire it. Nothing when nothing
/// changes.
pub fn evaluate_minute(alert: &AlertRecord, reading: Reading, now: Timestamp) -> Option<Evaluated> {
    let extreme =
        range_since(reading.minutes, unseen_since(alert)).and_then(|(high, low)| {
            match (alert.side, alert.definition.condition) {
                (Some(AlertSide::Below), _) | (None, AlertCondition::Above) => Some(high),
                (Some(AlertSide::Above), _) | (None, AlertCondition::Below) => Some(low),
                (None, _) => None,
            }
        });
    let mut record = alert.clone();
    let mut fired = None;
    let mut changed = false;
    let path: Vec<Option<f64>> = match (extreme, reading.value) {
        (Some(extreme), value) => vec![Some(extreme), value],
        (None, value) => vec![value],
    };
    for value in path {
        let Some(outcome) = evaluate(&record, value, now) else {
            continue;
        };
        changed = true;
        fired = fired.or(outcome.fired);
        record = AlertRecord {
            status: outcome.status,
            side: outcome.side,
            trigger_count: record.trigger_count + u32::from(outcome.fired.is_some()),
            last_triggered_at: outcome
                .fired
                .map_or(record.last_triggered_at, |_| Some(now)),
            last_value: outcome.fired.or(record.last_value),
            updated_at: now,
            ..record
        };
    }
    changed.then_some(Evaluated { record, fired })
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
    /// `expired` as soon as the expiration passes, even before the job records it.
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
pub struct AlertChangesQuery {
    /// The highest notification id already seen; left out when none was.
    after: Option<NotificationId>,
    /// The version the last check returned; left out on the first check, which reads everything.
    version: Option<AlertVersion>,
}

/// What changed since a tab's last check.
#[derive(Debug, Serialize, ToSchema)]
pub struct AlertChanges {
    /// Pass it to the next check. It moves with every change to the person's alerts and every
    /// new notification.
    version: AlertVersion,
    /// The person's alerts, newest first, when the version moved; absent when it did not.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(max_items = 100)]
    alerts: Option<Vec<Alert>>,
    /// New notifications of every kind after `after`, oldest first: alert triggers, delistings
    /// and chat mentions.
    #[schema(max_items = 50)]
    notifications: Vec<Notification>,
    /// More notifications wait after these: check again at once.
    more: bool,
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

/// The status people see: an armed alert past its expiration reads as expired before the job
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
        armed_at: Some(now),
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
    // Only the definition and what arming sets are written, so a trigger the job records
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
/// notification per alert and delisting, however often it is called, which open tabs then
/// read like any other. Run by the ingester's cron, outside any request. The alerts stay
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

/// What changed for the person since `version`: one row when nothing did. When it moved, the
/// person's alerts and their notifications after `after`, of every kind, in one round trip. Open
/// tabs call it every few seconds (`VISIBLE_CHECK`); alerts are evaluated by the per-minute job,
/// not here.
#[utoipa::path(
    get,
    path = "/v1/alerts/changes",
    tag = "alerts",
    security(("session" = [])),
    params(AlertChangesQuery),
    responses(
        (status = 200, description = "What changed; only the version when nothing did", body = AlertChanges),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Alerts are unavailable", body = ErrorResponse)
    )
)]
pub async fn alert_changes(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<AlertChangesQuery>, QueryRejection>,
) -> Result<Json<AlertChanges>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let store = &state.alerts()?.store;
    if let Some(seen) = query.version {
        let version = store.version(owner).await.map_err(unavailable)?;
        if version == seen {
            return Ok(Json(AlertChanges {
                version,
                alerts: None,
                notifications: Vec::new(),
                more: false,
            }));
        }
    }
    let watched = store
        .watch(owner, query.after, CHECK_BATCH)
        .await
        .map_err(unavailable)?;
    let now = state.services()?.clock.now();
    Ok(Json(AlertChanges {
        version: watched.version,
        alerts: Some(Alert::all(watched.alerts, now)),
        more: watched.notifications.len() >= CHECK_BATCH as usize,
        notifications: watched
            .notifications
            .into_iter()
            .map(Notification::from)
            .collect(),
    }))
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
            armed_at: Some(Timestamp::from_unix_ms(0)),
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

    const MINUTE_OPEN: Timestamp = Timestamp::from_unix_ms(900_000);

    fn minute(high: f64, low: f64, value: f64) -> Reading<'static> {
        let minutes = Box::leak(Box::new([MinuteRange {
            open: MINUTE_OPEN,
            high,
            low,
        }]));
        Reading {
            value: Some(value),
            minutes,
        }
    }

    #[test]
    fn a_spike_that_crosses_and_comes_back_within_the_minute_fires_at_its_extreme() {
        // Below the level, a high above it, back below by the run.
        let up = alert(AlertCondition::CrossingUp, AlertFrequency::Once);
        let evaluated = evaluate_minute(&up, minute(104.0, 97.0, 98.0), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(104.0));
        assert_eq!(evaluated.record.status, AlertStatus::Triggered);
        assert_eq!(evaluated.record.trigger_count, 1);
        // The same from above, through the low.
        let mut down = alert(AlertCondition::CrossingDown, AlertFrequency::Once);
        down.side = Some(AlertSide::Above);
        let evaluated = evaluate_minute(&down, minute(103.0, 96.0, 102.0), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(96.0));
        // A range that stays on its side changes nothing.
        assert_eq!(evaluate_minute(&up, minute(99.5, 97.0, 98.0), NOW), None);
    }

    #[test]
    fn a_minute_records_where_the_value_ended() {
        // Crossing up then back down: an every-time crossing fires once and, cooling, holds the
        // move back down for the next run.
        let every = alert(AlertCondition::Crossing, AlertFrequency::EveryTime);
        let evaluated = evaluate_minute(&every, minute(104.0, 97.0, 98.0), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(104.0));
        assert_eq!(evaluated.record.side, Some(AlertSide::Above));
        assert_eq!(evaluated.record.last_triggered_at, Some(NOW));
        // A crossing up that came back down without firing a down-only alert moves its side.
        let down = alert(AlertCondition::CrossingDown, AlertFrequency::Once);
        let evaluated = evaluate_minute(&down, minute(104.0, 97.0, 98.0), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(98.0));
        // Greater than fires on the high even when the value is back under the level.
        let above = alert(AlertCondition::Above, AlertFrequency::Once);
        let evaluated = evaluate_minute(&above, minute(101.0, 95.0, 96.0), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(101.0));
    }

    #[test]
    fn prices_from_before_an_alert_was_armed_never_fire_it() {
        let mut up = alert(AlertCondition::CrossingUp, AlertFrequency::Once);
        up.armed_at = Some(MINUTE_OPEN + Duration::from_secs(20));
        assert_eq!(evaluate_minute(&up, minute(104.0, 97.0, 98.0), NOW), None);
        // Armed when the minute opened, or before it was recorded, it counts.
        up.armed_at = Some(MINUTE_OPEN);
        assert!(evaluate_minute(&up, minute(104.0, 97.0, 98.0), NOW).is_some());
        up.armed_at = None;
        assert!(evaluate_minute(&up, minute(104.0, 97.0, 98.0), NOW).is_some());
    }

    #[test]
    fn a_minute_counts_only_after_the_side_it_is_compared_with_was_seen() {
        // Seen below a second into the minute: its high may have come before that, so it says
        // nothing about a move up, and the current value decides.
        let mut up = alert(AlertCondition::CrossingUp, AlertFrequency::Once);
        up.updated_at = MINUTE_OPEN + Duration::from_secs(1);
        assert_eq!(evaluate_minute(&up, minute(101.0, 99.0, 99.0), NOW), None);
        up.updated_at = MINUTE_OPEN;
        assert!(evaluate_minute(&up, minute(101.0, 99.0, 99.0), NOW).is_some());
    }

    #[test]
    fn a_spike_left_unwritten_fires_from_the_minutes_after_it() {
        // A run that saw the spike could not write it; the next reads that minute again.
        let up = alert(AlertCondition::CrossingUp, AlertFrequency::Once);
        let minutes = [
            MinuteRange {
                open: MINUTE_OPEN,
                high: 104.0,
                low: 97.0,
            },
            MinuteRange {
                open: MINUTE_OPEN + Duration::from_secs(60),
                high: 99.0,
                low: 97.0,
            },
        ];
        let reading = Reading {
            value: Some(98.0),
            minutes: &minutes,
        };
        let evaluated = evaluate_minute(&up, reading, NOW).unwrap();
        assert_eq!(evaluated.fired, Some(104.0));
        assert_eq!(
            range_since(&minutes, MINUTE_OPEN + Duration::from_secs(1)),
            Some((99.0, 97.0))
        );
        assert_eq!(range_since(&minutes, NOW), None);
    }

    #[test]
    fn a_move_while_cooling_down_never_fires_later() {
        // Fired up at the minute's open; the dip below came within the minute it cools down.
        let mut every = alert(AlertCondition::Crossing, AlertFrequency::EveryTime);
        every.side = Some(AlertSide::Above);
        every.last_triggered_at = Some(MINUTE_OPEN - Duration::from_secs(30));
        every.updated_at = MINUTE_OPEN - Duration::from_secs(30);
        let later = MINUTE_OPEN + Duration::from_secs(120);
        assert_eq!(
            evaluate_minute(&every, minute(103.0, 97.0, 102.0), later),
            None
        );
    }

    #[test]
    fn without_a_range_the_current_value_decides_and_expiry_needs_no_value() {
        let up = alert(AlertCondition::CrossingUp, AlertFrequency::Once);
        let current = |value| Reading {
            value,
            minutes: &[],
        };
        assert_eq!(evaluate_minute(&up, current(Some(98.0)), NOW), None);
        let evaluated = evaluate_minute(&up, current(Some(101.0)), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(101.0));
        let mut expiring = up.clone();
        expiring.definition.expires_at = Some(NOW);
        let evaluated = evaluate_minute(&expiring, current(None), NOW).unwrap();
        assert_eq!(evaluated.record.status, AlertStatus::Expired);
        assert_eq!(evaluated.fired, None);
        assert_eq!(evaluate_minute(&up, current(None), NOW), None);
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
        let changes = &schemas["AlertChanges"]["properties"];
        assert_eq!(changes["alerts"]["maxItems"], MAX_ALERTS);
        assert_eq!(changes["notifications"]["maxItems"], CHECK_BATCH);
    }
}
