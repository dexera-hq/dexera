//! Every Intelligence source's state, positioning weeks, market statistics, funding and the banks'
//! meetings, in the market database. The statements are in `intelligence::sql`.

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::json;

use super::{D1Store, number, optional_text, optional_time, stored, text, time};
use crate::{
    clock::{CivilDate, Span, Timestamp},
    intelligence::{
        SourceId, SourceStatus,
        calendar::EventImportance,
        economic::{
            CountryCurrency, EconomicSector, MAX_COUNTRIES, StoredEconomicDetail,
            StoredEconomicEvent,
            store::{EconomicFilter, EconomicStore},
        },
        funding::{FundingSeries, FundingSummary, store::FundingStore},
        lexicon::MAX_MARKET_ROWS,
        meetings::{CentralBank, MAX_BANKS, MAX_MEETINGS, Meeting, store::MeetingStore},
        positioning::{
            CotMarket, GROUPS, Position, ReportRow,
            store::{MAX_ROWS, PositioningStore},
        },
        source::{MAX_CURSOR_BYTES, SourceState},
        sql,
        stats::{MarketStats, store::StatsStore},
        store::SourceStore,
    },
    market::InstrumentId,
    store::{StoreError, StoreResult},
};

#[derive(Deserialize)]
struct SourceRow {
    source: String,
    status: String,
    etag: Option<String>,
    last_modified: Option<String>,
    checked_at: Option<i64>,
    changed_at: Option<i64>,
    failures: i64,
    day: i64,
    day_items: i64,
    cursor: Option<String>,
}

impl SourceRow {
    fn into_state(self) -> StoreResult<SourceState> {
        Ok(SourceState {
            source: stored(&self.source, SourceId::parse)?,
            status: stored(&self.status, SourceStatus::parse)?,
            etag: self.etag,
            last_modified: self.last_modified,
            checked_at: self.checked_at.map(Timestamp::from_unix_ms),
            changed_at: self.changed_at.map(Timestamp::from_unix_ms),
            failures: u32::try_from(self.failures).unwrap_or(u32::MAX),
            day: self.day,
            day_items: u32::try_from(self.day_items).unwrap_or(u32::MAX),
            cursor: self
                .cursor
                .filter(|cursor| cursor.len() <= MAX_CURSOR_BYTES),
        })
    }
}

/// The values `sql::SAVE_STATE` binds, in its order.
pub(super) fn state_values(state: &SourceState) -> Vec<worker::wasm_bindgen::JsValue> {
    vec![
        text(state.source.as_str()),
        text(state.status.as_str()),
        optional_text(state.etag.as_deref()),
        optional_text(state.last_modified.as_deref()),
        optional_time(state.checked_at),
        optional_time(state.changed_at),
        number(state.failures),
        number(state.day),
        number(state.day_items),
        optional_text(state.cursor.as_deref()),
    ]
}

#[async_trait]
impl SourceStore for D1Store {
    async fn source_state(&self, source: SourceId) -> StoreResult<Option<SourceState>> {
        self.first::<SourceRow>(
            "intel_source_state",
            sql::SOURCE_STATE,
            vec![text(source.as_str())],
        )
        .await?
        .map(SourceRow::into_state)
        .transpose()
    }
}

#[derive(Deserialize)]
struct WeekRow {
    market: String,
    report_date: i64,
    open_interest: i64,
    positions: String,
}

impl WeekRow {
    fn into_row(self) -> StoreResult<ReportRow> {
        let market = stored(&self.market, CotMarket::parse)?;
        // Every family has `GROUPS` groups; a row with another count does not read.
        let positions: [Position; GROUPS] =
            serde_json::from_str(&self.positions).map_err(|_| {
                tracing::error!("positioning_row_unreadable");
                StoreError
            })?;
        Ok(ReportRow {
            market,
            report_date: Timestamp::from_unix_ms(self.report_date).date(),
            open_interest: self.open_interest,
            positions,
        })
    }
}

#[async_trait]
impl PositioningStore for D1Store {
    async fn save(&self, state: &SourceState, rows: &[ReportRow]) -> StoreResult<()> {
        let mut statements = Vec::new();
        if !rows.is_empty() {
            let payload = json!(
                rows.iter()
                    .map(|row| json!([
                        row.market.as_str(),
                        row.report_date.midnight().unix_ms(),
                        row.open_interest,
                        json!(row.positions).to_string(),
                    ]))
                    .collect::<Vec<_>>()
            )
            .to_string();
            statements.push((
                sql::SAVE_WEEKS,
                vec![text(&payload), optional_time(state.checked_at)],
            ));
        }
        statements.push((sql::SAVE_STATE, state_values(state)));
        self.batch("cot_save", statements).await.map(drop)
    }

    async fn weeks(&self, since: CivilDate) -> StoreResult<Vec<ReportRow>> {
        self.all::<WeekRow>(
            "cot_weeks",
            sql::WEEKS,
            vec![time(since.midnight()), number(MAX_ROWS)],
        )
        .await?
        .into_iter()
        .map(WeekRow::into_row)
        .collect()
    }

    async fn expire(&self, before: CivilDate) -> StoreResult<()> {
        self.batch(
            "cot_expire",
            vec![(sql::EXPIRE_WEEKS, vec![time(before.midnight())])],
        )
        .await
        .map(drop)
    }
}

#[derive(Deserialize)]
struct StatsRow {
    instrument: String,
    detail: String,
}

impl StatsRow {
    /// The statistics, when the detail reads and is the row's market's. A row of an older shape
    /// is left out until it is computed again.
    fn into_stats(self) -> Option<MarketStats> {
        serde_json::from_str::<MarketStats>(&self.detail)
            .ok()
            .filter(|stats| stats.instrument.as_str() == self.instrument && stats.is_whole())
    }
}

#[async_trait]
impl StatsStore for D1Store {
    async fn save(&self, state: &SourceState, stats: Option<&MarketStats>) -> StoreResult<()> {
        let mut statements = Vec::new();
        if let Some(stats) = stats {
            let detail = serde_json::to_string(stats).map_err(|_| StoreError)?;
            statements.push((
                sql::SAVE_STATS,
                vec![
                    text(stats.instrument.as_str()),
                    time(stats.computed_at_ms),
                    text(&detail),
                ],
            ));
        }
        statements.push((sql::SAVE_STATE, state_values(state)));
        self.batch("stats_save", statements).await.map(drop)
    }

    async fn all(&self) -> StoreResult<Vec<MarketStats>> {
        let rows = self
            .all::<StatsRow>("stats_all", sql::ALL_STATS, vec![number(MAX_MARKET_ROWS)])
            .await?;
        Ok(rows.into_iter().filter_map(StatsRow::into_stats).collect())
    }
}

#[derive(Deserialize)]
struct FundingRow {
    instrument: String,
    summary: String,
    #[serde(default)]
    series: Option<String>,
}

impl FundingRow {
    /// The summary, when it reads and is the row's market's. A row of an older shape is left out
    /// until the market is read again.
    fn summary(&self) -> Option<FundingSummary> {
        serde_json::from_str::<FundingSummary>(&self.summary)
            .ok()
            .filter(|summary| summary.instrument.as_str() == self.instrument)
    }

    fn history(&self) -> Option<(FundingSeries, FundingSummary)> {
        let series = serde_json::from_str::<FundingSeries>(self.series.as_deref()?)
            .ok()
            .filter(|series| series.instrument.as_str() == self.instrument && series.is_whole())?;
        Some((series, self.summary()?))
    }
}

#[async_trait]
impl FundingStore for D1Store {
    async fn history(
        &self,
        instrument: &InstrumentId,
    ) -> StoreResult<Option<(FundingSeries, FundingSummary)>> {
        Ok(self
            .first::<FundingRow>(
                "funding_history",
                sql::FUNDING,
                vec![text(instrument.as_str())],
            )
            .await?
            .as_ref()
            .and_then(FundingRow::history))
    }

    async fn save(
        &self,
        state: &SourceState,
        record: Option<(&FundingSeries, &FundingSummary)>,
    ) -> StoreResult<()> {
        let mut statements = Vec::new();
        if let Some((series, summary)) = record {
            let summary_json = serde_json::to_string(summary).map_err(|_| StoreError)?;
            let series_json = serde_json::to_string(series).map_err(|_| StoreError)?;
            statements.push((
                sql::SAVE_FUNDING,
                vec![
                    text(series.instrument.as_str()),
                    time(summary.computed_at_ms),
                    text(&summary_json),
                    text(&series_json),
                ],
            ));
        }
        statements.push((sql::SAVE_STATE, state_values(state)));
        self.batch("funding_save", statements).await.map(drop)
    }

    async fn summaries(&self) -> StoreResult<Vec<FundingSummary>> {
        let rows = self
            .all::<FundingRow>(
                "funding_summaries",
                sql::FUNDING_SUMMARIES,
                vec![number(MAX_MARKET_ROWS)],
            )
            .await?;
        Ok(rows.iter().filter_map(FundingRow::summary).collect())
    }
}

#[derive(Deserialize)]
struct MeetingsRow {
    bank: String,
    detail: String,
}

#[async_trait]
impl MeetingStore for D1Store {
    async fn save(
        &self,
        state: &SourceState,
        bank: CentralBank,
        meetings: Option<&[Meeting]>,
    ) -> StoreResult<()> {
        let mut statements = Vec::new();
        if let Some(meetings) = meetings {
            let detail = serde_json::to_string(meetings).map_err(|_| StoreError)?;
            statements.push((
                sql::SAVE_MEETINGS,
                vec![
                    text(bank.as_str()),
                    optional_time(state.checked_at),
                    text(&detail),
                ],
            ));
        }
        statements.push((sql::SAVE_STATE, state_values(state)));
        self.batch("meetings_save", statements).await.map(drop)
    }

    async fn meetings(&self) -> StoreResult<Vec<Meeting>> {
        let rows = self
            .all::<MeetingsRow>("meetings_all", sql::MEETINGS, vec![number(MAX_BANKS)])
            .await?;
        // A bank's row that does not read, or holds another bank's meetings, is left out.
        Ok(rows
            .into_iter()
            .filter_map(|row| {
                let bank = CentralBank::parse(&row.bank)?;
                let meetings: Vec<Meeting> = serde_json::from_str(&row.detail).ok()?;
                (meetings.len() <= MAX_MEETINGS
                    && meetings.iter().all(|meeting| meeting.bank == bank))
                .then_some(meetings)
            })
            .flatten()
            .collect())
    }
}

#[derive(Deserialize)]
struct EconomicEventRow {
    id: String,
    event_id: String,
    at_ms: i64,
    country: String,
    currency: String,
    importance: String,
    sector: String,
    detail: String,
}

impl EconomicEventRow {
    fn into_event(self) -> Option<StoredEconomicEvent> {
        let importance = EventImportance::parse(&self.importance)?;
        let sector = EconomicSector::parse(&self.sector)?;
        let detail: StoredEconomicDetail = serde_json::from_str(&self.detail).ok()?;
        Some(StoredEconomicEvent {
            id: self.id,
            event_id: self.event_id,
            at_ms: Timestamp::from_unix_ms(self.at_ms),
            country: self.country,
            currency: self.currency,
            importance,
            sector,
            detail,
        })
    }
}

#[derive(Deserialize)]
struct CountryCurrencyRow {
    country: String,
    currency: String,
}

#[async_trait]
impl EconomicStore for D1Store {
    async fn save(&self, state: &SourceState, events: &[StoredEconomicEvent]) -> StoreResult<()> {
        let mut statements = Vec::new();
        if !events.is_empty() {
            let mut rows = Vec::with_capacity(events.len());
            for event in events {
                let detail = serde_json::to_string(&event.detail).map_err(|_| StoreError)?;
                rows.push(json!({
                    "id": event.id,
                    "event_id": event.event_id,
                    "at_ms": event.at_ms.unix_ms(),
                    "country": event.country,
                    "currency": event.currency,
                    "importance": event.importance.as_str(),
                    "sector": event.sector.as_str(),
                    "detail": detail,
                }));
            }
            let payload = serde_json::to_string(&rows).map_err(|_| StoreError)?;
            statements.push((
                sql::SAVE_ECONOMIC_EVENTS,
                vec![text(&payload), optional_time(state.checked_at)],
            ));
        }
        statements.push((sql::SAVE_STATE, state_values(state)));
        self.batch("economic_save", statements).await.map(drop)
    }

    async fn events(
        &self,
        span: Span,
        filter: &EconomicFilter,
        limit: usize,
    ) -> StoreResult<Vec<StoredEconomicEvent>> {
        let countries = (!filter.countries.is_empty())
            .then(|| serde_json::to_string(&filter.countries).ok())
            .flatten();
        let importance = (!filter.importance.is_empty())
            .then(|| {
                let names: Vec<&str> = filter
                    .importance
                    .iter()
                    .map(|level| level.as_str())
                    .collect();
                serde_json::to_string(&names).ok()
            })
            .flatten();
        let sectors = (!filter.sectors.is_empty())
            .then(|| {
                let names: Vec<&str> = filter
                    .sectors
                    .iter()
                    .map(|sector| sector.as_str())
                    .collect();
                serde_json::to_string(&names).ok()
            })
            .flatten();
        let rows = self
            .all::<EconomicEventRow>(
                "economic_events",
                sql::ECONOMIC_EVENTS,
                vec![
                    time(span.start),
                    time(span.end),
                    optional_text(countries.as_deref()),
                    optional_text(importance.as_deref()),
                    optional_text(sectors.as_deref()),
                    number(u32::try_from(limit).unwrap_or(u32::MAX)),
                ],
            )
            .await?;
        Ok(rows
            .into_iter()
            .filter_map(EconomicEventRow::into_event)
            .collect())
    }

    async fn history(&self, event_id: &str, limit: usize) -> StoreResult<Vec<StoredEconomicEvent>> {
        let rows = self
            .all::<EconomicEventRow>(
                "economic_event_history",
                sql::ECONOMIC_EVENT_HISTORY,
                vec![
                    text(event_id),
                    number(u32::try_from(limit).unwrap_or(u32::MAX)),
                ],
            )
            .await?;
        Ok(rows
            .into_iter()
            .filter_map(EconomicEventRow::into_event)
            .collect())
    }

    async fn countries(&self) -> StoreResult<Vec<CountryCurrency>> {
        let rows = self
            .all::<CountryCurrencyRow>(
                "economic_countries",
                sql::ECONOMIC_COUNTRIES,
                vec![number(MAX_COUNTRIES)],
            )
            .await?;
        Ok(rows
            .into_iter()
            .map(|row| CountryCurrency {
                country: row.country,
                currency: row.currency,
            })
            .collect())
    }

    async fn expire(&self, before: Timestamp) -> StoreResult<()> {
        self.batch(
            "economic_expire",
            vec![(sql::EXPIRE_ECONOMIC_EVENTS, vec![time(before)])],
        )
        .await
        .map(drop)
    }
}
