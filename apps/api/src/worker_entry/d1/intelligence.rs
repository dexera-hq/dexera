//! Every Intelligence source's state, positioning weeks and market statistics, in the market
//! database. The statements are in `intelligence::sql`.

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::json;

use super::{D1Store, number, optional_text, optional_time, stored, text, time};
use crate::{
    clock::{CivilDate, Timestamp},
    intelligence::{
        SourceId, SourceStatus,
        positioning::{
            CotMarket, GROUPS, Position, ReportRow,
            store::{MAX_ROWS, PositioningStore},
        },
        source::{MAX_CURSOR_BYTES, SourceState},
        sql,
        stats::{MarketStats, store::MAX_MARKETS, store::StatsStore},
        store::SourceStore,
    },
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
            .all::<StatsRow>("stats_all", sql::ALL_STATS, vec![number(MAX_MARKETS)])
            .await?;
        Ok(rows.into_iter().filter_map(StatsRow::into_stats).collect())
    }
}
