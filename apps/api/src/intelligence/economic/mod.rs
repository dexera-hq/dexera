//! Global economic calendar releases (actual, forecast, previous and historical prints),
//! ingested on a bounded schedule behind `SourceTransport` and served alongside Dexera's built-in
//! crypto and central-bank schedules ([ADR 0028]).
//!
//! The page presents everything as Dexera's Intelligence and never names an upstream provider.
//! Nothing here trades or feeds `outlook`: `outlook` continues to read only Dexera's curated
//! schedule (`calendar::next_for`).
//!
//! [ADR 0028]: ../../../../../docs/decisions/0028-economic-calendar.md

pub mod feed;
pub mod ingest;
pub mod store;

use std::{
    collections::VecDeque,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use self::{
    feed::{EconomicFeed, MAX_HISTORY_BYTES, history_url, parse_events, valid_event_id},
    store::{EconomicFilter, EconomicStore},
};
use super::{
    CONTEXT_TTL,
    cache::Kept,
    calendar::{CalendarEvent, EventImportance, EventKind},
    fetch::{ACCEPT_JSON, FetchRequest, Fetched, SourceTransport, Validators},
    lexicon::{MacroRole, TRACKED},
};
use crate::{
    clock::{Span, Timestamp},
    error::ApiError,
    market::InstrumentId,
    schema::wire_enum,
};

/// Maximum distinct country/currency rows read from storage.
pub const MAX_COUNTRIES: u32 = 100;
/// Maximum historical prints returned for one economic series.
pub const MAX_HISTORY_PRINTS: usize = 24;
/// Maximum series histories cached per isolate.
const HISTORY_CACHE_CAP: usize = 32;
/// Maximum decimal digits carried for a figure.
pub const MAX_DIGITS: u8 = 6;
/// Maximum length of a stored occurrence id.
pub const MAX_ID_BYTES: usize = 64;
/// Maximum length of a stored economic series id (`event_id`).
pub const MAX_EVENT_ID_BYTES: usize = 80;
/// Maximum characters of a release title kept.
pub const MAX_TITLE_CHARS: usize = 160;

wire_enum! {
    /// Macro sector of an economic calendar release.
    EconomicSector {
        Prices = "prices",
        Jobs = "jobs",
        Money = "money",
        Gdp = "gdp",
        Business = "business",
        Consumer = "consumer",
        Housing = "housing",
        Trade = "trade",
        Government = "government",
        Market = "market",
        Crypto = "crypto",
        Other = "other",
    }
}

wire_enum! {
    /// Whether an occurrence is a numeric release, a scheduled event/speech or a holiday.
    EconomicEventType {
        Indicator = "indicator",
        Event = "event",
        Holiday = "holiday",
    }
}

wire_enum! {
    /// Unit of an economic release's figures.
    EconomicUnit {
        Percent = "percent",
        Currency = "currency",
        Usd = "usd",
        Barrel = "barrel",
        Job = "job",
        People = "people",
        CubicFeet = "cubic_feet",
        None = "none",
    }
}

wire_enum! {
    /// Magnitude multiplier applied to an economic figure.
    EconomicMultiplier {
        None = "none",
        Thousands = "thousands",
        Millions = "millions",
        Billions = "billions",
        Trillions = "trillions",
    }
}

wire_enum! {
    /// How a released actual value compares to its consensus forecast.
    EconomicSurprise {
        Above = "above",
        Below = "below",
        Inline = "inline",
    }
}

/// Economic release details attached to a `CalendarEvent` of kind `EconomicRelease`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct EconomicRelease {
    /// Stable series identifier used to query historical prints.
    pub event_id: String,
    pub title: String,
    /// Two-letter uppercase ISO country/region code (e.g. `US`, `EU`, `GB`).
    pub country: String,
    /// Three-letter uppercase currency code (e.g. `USD`, `EUR`, `GBP`).
    pub currency: String,
    pub sector: EconomicSector,
    pub event_type: EconomicEventType,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub period_ms: Option<Timestamp>,
    pub unit: EconomicUnit,
    pub multiplier: EconomicMultiplier,
    #[schema(minimum = 0, maximum = 6)]
    pub digits: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub forecast: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revised_previous: Option<f64>,
    pub revision: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub surprise: Option<EconomicSurprise>,
}

/// One historical or upcoming print of an economic series.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct EconomicPrint {
    pub id: String,
    pub at_ms: Timestamp,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub period_ms: Option<Timestamp>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub forecast: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revised_previous: Option<f64>,
    pub revision: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub surprise: Option<EconomicSurprise>,
}

/// An economic series with its recent prints, newest first.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct EconomicEventHistory {
    pub event_id: String,
    pub title: String,
    pub country: String,
    pub currency: String,
    pub importance: EventImportance,
    pub sector: EconomicSector,
    pub event_type: EconomicEventType,
    pub unit: EconomicUnit,
    pub multiplier: EconomicMultiplier,
    #[schema(minimum = 0, maximum = 6)]
    pub digits: u8,
    pub markets: Vec<InstrumentId>,
    /// True when live upstream history could not be read and stored prints were served instead.
    pub partial: bool,
    pub prints: Vec<EconomicPrint>,
}

/// One country and currency available in the economic calendar.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, ToSchema)]
pub struct CountryCurrency {
    pub country: String,
    pub currency: String,
}

/// Compact detail JSON persisted in `intel_economic_events.detail`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoredEconomicDetail {
    pub title: String,
    pub event_type: EconomicEventType,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub period_ms: Option<Timestamp>,
    pub unit: EconomicUnit,
    pub multiplier: EconomicMultiplier,
    pub digits: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub forecast: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revised_previous: Option<f64>,
    pub revision: i32,
    pub tentative: bool,
    pub approximate_time: bool,
}

/// One validated economic calendar occurrence as stored in D1.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredEconomicEvent {
    pub id: String,
    pub event_id: String,
    pub at_ms: Timestamp,
    pub country: String,
    pub currency: String,
    pub importance: EventImportance,
    pub sector: EconomicSector,
    pub detail: StoredEconomicDetail,
}

impl StoredEconomicEvent {
    pub fn into_calendar_event(self) -> CalendarEvent {
        let surprise =
            compute_surprise(self.detail.actual, self.detail.forecast, self.detail.digits);
        let markets = affected_markets(&self.country, &self.currency, self.sector, self.importance);
        CalendarEvent {
            id: format!("econ-{}", self.id),
            kind: EventKind::EconomicRelease,
            importance: self.importance,
            at_ms: self.at_ms,
            markets,
            note: None,
            tentative: self.detail.tentative,
            bank: None,
            approximate_time: self.detail.approximate_time,
            economic: Some(EconomicRelease {
                event_id: self.event_id,
                title: self.detail.title,
                country: self.country,
                currency: self.currency,
                sector: self.sector,
                event_type: self.detail.event_type,
                period_ms: self.detail.period_ms,
                unit: self.detail.unit,
                multiplier: self.detail.multiplier,
                digits: self.detail.digits,
                actual: self.detail.actual,
                forecast: self.detail.forecast,
                previous: self.detail.previous,
                revised_previous: self.detail.revised_previous,
                revision: self.detail.revision,
                surprise,
            }),
        }
    }

    pub fn into_print(self) -> EconomicPrint {
        let surprise =
            compute_surprise(self.detail.actual, self.detail.forecast, self.detail.digits);
        EconomicPrint {
            id: self.id,
            at_ms: self.at_ms,
            period_ms: self.detail.period_ms,
            actual: self.detail.actual,
            forecast: self.detail.forecast,
            previous: self.detail.previous,
            revised_previous: self.detail.revised_previous,
            revision: self.detail.revision,
            surprise,
        }
    }
}

/// Compares `actual` to `forecast` within half of the least significant displayed digit.
pub fn compute_surprise(
    actual: Option<f64>,
    forecast: Option<f64>,
    digits: u8,
) -> Option<EconomicSurprise> {
    let (actual, forecast) = (actual?, forecast?);
    if !actual.is_finite() || !forecast.is_finite() {
        return None;
    }
    let scale = 10f64.powi(i32::from(digits.min(MAX_DIGITS)));
    let epsilon = 0.5 / scale;
    let delta = actual - forecast;
    if delta.abs() < epsilon {
        Some(EconomicSurprise::Inline)
    } else if delta > 0.0 {
        Some(EconomicSurprise::Above)
    } else {
        Some(EconomicSurprise::Below)
    }
}

/// Tracked perpetuals that an economic release typically moves, derived from economy, sector and
/// importance so minor prints carry no noisy logos.
pub fn affected_markets(
    country: &str,
    currency: &str,
    sector: EconomicSector,
    importance: EventImportance,
) -> Vec<InstrumentId> {
    let macro_sector = matches!(
        sector,
        EconomicSector::Prices | EconomicSector::Jobs | EconomicSector::Money | EconomicSector::Gdp
    );
    let moves_macro = (country == "US"
        && matches!(importance, EventImportance::High | EventImportance::Medium)
        && macro_sector)
        || (matches!(currency, "EUR" | "JPY" | "GBP" | "CNY")
            && importance == EventImportance::High
            && macro_sector);
    if !moves_macro {
        return Vec::new();
    }
    TRACKED
        .iter()
        .filter(|market| market.macro_role != MacroRole::None)
        .map(|market| market.id())
        .collect()
}

/// Bounded per-isolate LRU cache for series histories.
#[derive(Default)]
struct HistoryCache {
    entries: Mutex<VecDeque<(String, Timestamp, EconomicEventHistory)>>,
}

impl HistoryCache {
    fn lock(&self) -> MutexGuard<'_, VecDeque<(String, Timestamp, EconomicEventHistory)>> {
        self.entries.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn get(&self, event_id: &str, now: Timestamp) -> Option<EconomicEventHistory> {
        let mut entries = self.lock();
        entries.retain(|(_, until, _)| now < *until);
        entries
            .iter()
            .find(|(key, _, _)| key == event_id)
            .map(|(_, _, value)| value.clone())
    }

    fn put(&self, event_id: String, value: EconomicEventHistory, until: Timestamp) {
        let mut entries = self.lock();
        entries.retain(|(key, _, _)| key != &event_id);
        while entries.len() >= HISTORY_CACHE_CAP {
            entries.pop_front();
        }
        entries.push_back((event_id, until, value));
    }
}

/// Economic calendar reads and per-isolate caches.
pub struct EconomicServices {
    pub store: Arc<dyn EconomicStore>,
    transport: Option<Arc<dyn SourceTransport>>,
    feed: Option<&'static EconomicFeed>,
    countries: Kept<Arc<[CountryCurrency]>>,
    history: HistoryCache,
}

impl EconomicServices {
    pub fn new(
        store: Arc<dyn EconomicStore>,
        transport: Option<Arc<dyn SourceTransport>>,
        feed: Option<&'static EconomicFeed>,
    ) -> Self {
        Self {
            store,
            transport,
            feed,
            countries: Kept::default(),
            history: HistoryCache::default(),
        }
    }

    /// Stored events matching `filter` in `span`, requesting `limit + 1` to detect truncation.
    pub async fn events(
        &self,
        span: Span,
        filter: &EconomicFilter,
        limit: usize,
    ) -> Result<(Vec<StoredEconomicEvent>, bool), ApiError> {
        let mut rows = self
            .store
            .events(span, filter, limit.saturating_add(1))
            .await
            .map_err(|_| ApiError::ContextUnavailable)?;
        let truncated = rows.len() > limit;
        rows.truncate(limit);
        Ok((rows, truncated))
    }

    /// Distinct `(country, currency)` pairs present in storage, cached per isolate.
    pub async fn countries(&self, now: Timestamp) -> Result<Arc<[CountryCurrency]>, ApiError> {
        self.countries
            .get_or_load(now, CONTEXT_TTL, async {
                self.store
                    .countries()
                    .await
                    .map(Arc::from)
                    .map_err(|_| ApiError::ContextUnavailable)
            })
            .await
    }

    /// Series history for `event_id`: fetches live upstream history (cached per isolate for
    /// `CONTEXT_TTL`) and merges or falls back to stored D1 occurrences.
    pub async fn history(
        &self,
        event_id: &str,
        now: Timestamp,
    ) -> Result<EconomicEventHistory, ApiError> {
        if !valid_event_id(event_id) {
            return Err(ApiError::InvalidRequest);
        }
        if let Some(cached) = self.history.get(event_id, now) {
            return Ok(cached);
        }
        let mut partial = false;
        let mut upstream: Vec<StoredEconomicEvent> = Vec::new();
        if let (Some(transport), Some(feed)) = (&self.transport, self.feed) {
            let url = history_url(feed, event_id);
            let validators = Validators::default();
            let request = FetchRequest {
                url: &url,
                accept: ACCEPT_JSON,
                validators: &validators,
                max_bytes: MAX_HISTORY_BYTES,
            };
            match transport.get(&request).await {
                Fetched::Document { body, .. } => match parse_events(&body) {
                    Ok(parsed) => {
                        upstream = parsed
                            .events
                            .into_iter()
                            .filter(|event| event.event_id == event_id)
                            .collect();
                    }
                    Err(_) => {
                        tracing::warn!(event_id, "economic_history_malformed");
                        partial = true;
                    }
                },
                Fetched::Unchanged | Fetched::Rejected(404) => {}
                Fetched::Rejected(_) | Fetched::Unreachable | Fetched::Oversized => {
                    tracing::warn!(event_id, "economic_history_unreachable");
                    partial = true;
                }
            }
        }
        let stored = self
            .store
            .history(event_id, MAX_HISTORY_PRINTS)
            .await
            .unwrap_or_else(|_| {
                partial = true;
                Vec::new()
            });
        let combined = merge_series(upstream, stored);
        let Some(latest) = combined.first().cloned() else {
            return if partial {
                Err(ApiError::ContextUnavailable)
            } else {
                Err(ApiError::UnknownEvent)
            };
        };
        let markets = affected_markets(
            &latest.country,
            &latest.currency,
            latest.sector,
            latest.importance,
        );
        let prints: Vec<EconomicPrint> = combined
            .into_iter()
            .take(MAX_HISTORY_PRINTS)
            .map(StoredEconomicEvent::into_print)
            .collect();
        let history = EconomicEventHistory {
            event_id: latest.event_id,
            title: latest.detail.title,
            country: latest.country,
            currency: latest.currency,
            importance: latest.importance,
            sector: latest.sector,
            event_type: latest.detail.event_type,
            unit: latest.detail.unit,
            multiplier: latest.detail.multiplier,
            digits: latest.detail.digits,
            markets,
            partial,
            prints,
        };
        let ttl = if partial {
            std::time::Duration::from_secs(30)
        } else {
            CONTEXT_TTL
        };
        self.history
            .put(event_id.to_owned(), history.clone(), now + ttl);
        Ok(history)
    }
}

/// Merges live upstream prints with stored D1 prints by occurrence id (preferring upstream when
/// both exist), newest first.
fn merge_series(
    upstream: Vec<StoredEconomicEvent>,
    stored: Vec<StoredEconomicEvent>,
) -> Vec<StoredEconomicEvent> {
    let mut merged = upstream;
    for row in stored {
        if !merged.iter().any(|existing| existing.id == row.id) {
            merged.push(row);
        }
    }
    merged.sort_by(|left, right| {
        right
            .at_ms
            .cmp(&left.at_ms)
            .then_with(|| right.id.cmp(&left.id))
    });
    merged
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn surprise_respects_display_precision() {
        assert_eq!(
            compute_surprise(Some(0.3), Some(0.1), 1),
            Some(EconomicSurprise::Above)
        );
        assert_eq!(
            compute_surprise(Some(-0.1), Some(0.1), 1),
            Some(EconomicSurprise::Below)
        );
        assert_eq!(
            compute_surprise(Some(0.200_000_1), Some(0.2), 1),
            Some(EconomicSurprise::Inline)
        );
        assert_eq!(compute_surprise(None, Some(0.2), 1), None);
        assert_eq!(compute_surprise(Some(0.2), None, 1), None);
        assert_eq!(compute_surprise(Some(f64::NAN), Some(0.2), 1), None);
    }

    #[test]
    fn affected_markets_focuses_on_major_macro_releases() {
        assert!(
            !affected_markets("US", "USD", EconomicSector::Prices, EventImportance::High)
                .is_empty()
        );
        assert!(
            !affected_markets("EU", "EUR", EconomicSector::Money, EventImportance::High).is_empty()
        );
        assert!(
            affected_markets("US", "USD", EconomicSector::Housing, EventImportance::Low).is_empty()
        );
        assert!(
            affected_markets("BR", "BRL", EconomicSector::Prices, EventImportance::High).is_empty()
        );
    }
}
