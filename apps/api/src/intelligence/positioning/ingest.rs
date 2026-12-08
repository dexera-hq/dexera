//! The positioning ingester: one bounded run of one report family, on its slot of the market
//! cron (`worker_entry`).
//!
//! A run reads the family's state (one row). When the latest report that should be out is
//! already stored, it stops there: no request and no write, which is every run but one or two a
//! week. A report later than `LATE_AFTER` is asked for every `LATE_RETRY` instead. Otherwise it asks for the weeks after the latest stored (or `KEPT_WEEKS` back on a first
//! run), at most `report::ROWS_PER_RUN` and the day's room under `MAX_ROWS_PER_DAY`, and writes
//! them with the state in one batch. A full page may end mid-week, so its last week is read again
//! next run. A run therefore makes at most one fetch and two statements.

use std::time::Duration;

use super::{
    CotMarket, KEPT_WEEKS, LATE_AFTER, LATE_RETRY, MAX_ROWS_PER_DAY, due_at, expected_report,
    report::{self, ROWS_PER_RUN, ReportSource},
    store::PositioningStore,
};
use crate::{
    clock::{DAY, Timestamp},
    intelligence::{
        SourceStatus,
        fetch::{ACCEPT_JSON, FetchRequest, Fetched, SourceTransport, Validators},
        source::SourceState,
    },
};

const WEEK: Duration = Duration::from_secs(7 * 24 * 60 * 60);

/// Rows a family writes in a day at most: its capped weeks and a state row a run.
pub const fn rows_per_day(runs_per_day: usize) -> usize {
    MAX_ROWS_PER_DAY as usize + runs_per_day
}

/// What one run did, for the log and tests.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PositioningReport {
    /// None when the run stopped before recording one: nothing due, or the store failed.
    pub status: Option<SourceStatus>,
    pub fetched: bool,
    pub stored: usize,
    pub invalid: usize,
    pub duplicates: usize,
}

/// One run of `source`.
pub async fn run(
    source: &ReportSource,
    transport: &dyn SourceTransport,
    store: &dyn PositioningStore,
    now: Timestamp,
) -> PositioningReport {
    let id = source.source.id;
    let mut report = PositioningReport::default();
    let Ok(previous) = store.source_state(id).await else {
        tracing::error!(source = id.as_str(), "positioning_state_unreadable");
        return report;
    };
    let latest = previous
        .as_ref()
        .and_then(|state| state.cursor.as_deref())
        .and_then(|cursor| report::report_date(&format!("{cursor}T00:00:00.000")));
    let complete = previous
        .as_ref()
        .is_some_and(|state| state.status.is_healthy());
    let expected = expected_report(now);
    // A report dated anywhere in the expected week is current: a holiday can move it off Tuesday.
    if complete && latest.is_some_and(|latest| latest >= expected - DAY) {
        return report;
    }
    // Only the expected report is missing, well after it was due: it is late, so it is asked for
    // every `LATE_RETRY` rather than every run until it comes.
    let late_since = due_at(expected) + LATE_AFTER;
    let checked = previous.as_ref().and_then(|state| state.checked_at);
    if complete
        && latest.is_some_and(|latest| latest >= expected - WEEK - DAY)
        && checked.is_some_and(|checked| checked >= late_since && now < checked + LATE_RETRY)
    {
        return report;
    }
    let mut state = SourceState::starting(previous, id, now);
    let room = state.room(MAX_ROWS_PER_DAY).min(ROWS_PER_RUN);
    // A page must hold more than one week, so dropping its last leaves the others: a week has at
    // most one row per market.
    if room as usize <= CotMarket::ALL.len() {
        return report;
    }
    let since =
        latest.unwrap_or_else(|| now - Duration::from_secs(KEPT_WEEKS as u64 * 7 * 24 * 60 * 60));
    let url = source.url(report::civil(since), room);
    let validators = Validators::default();
    report.fetched = true;
    let request = FetchRequest {
        url: &url,
        accept: ACCEPT_JSON,
        validators: &validators,
        max_bytes: report::MAX_BYTES,
    };
    let mut rows = Vec::new();
    let status = match transport.get(&request).await {
        Fetched::Unchanged => SourceStatus::Unchanged,
        Fetched::Rejected(_) => SourceStatus::Rejected,
        Fetched::Unreachable => SourceStatus::Unreachable,
        Fetched::Oversized => SourceStatus::Oversized,
        Fetched::Document { body, .. } => match source.parse(&body) {
            None => SourceStatus::Malformed,
            Some(parsed) => {
                report.invalid = parsed.invalid;
                report.duplicates = parsed.duplicates;
                rows = parsed.rows;
                // A full page may have stopped inside its last week: that week is read again.
                if rows.len() + parsed.invalid + parsed.duplicates >= room as usize
                    && let Some(last) = rows.last().map(|row| row.report_date)
                    && rows.iter().any(|row| row.report_date < last)
                {
                    rows.retain(|row| row.report_date < last);
                }
                if let Some(newest) = rows.iter().map(|row| row.report_date).max() {
                    let date = report::civil(newest);
                    state.cursor = Some(format!(
                        "{:04}-{:02}-{:02}",
                        date.year, date.month, date.day
                    ));
                    state.changed_at = Some(now);
                }
                if parsed.invalid > 0 {
                    SourceStatus::Partial
                } else {
                    SourceStatus::Fresh
                }
            }
        },
    };
    state.day_items = state
        .day_items
        .saturating_add(u32::try_from(rows.len()).unwrap_or(u32::MAX));
    state.finish(status);
    report.status = Some(status);
    if store.save(&state, &rows).await.is_err() {
        tracing::error!(source = id.as_str(), "positioning_save_failed");
        report.status = None;
        return report;
    }
    report.stored = rows.len();
    if status.is_healthy() {
        tracing::info!(
            source = id.as_str(),
            status = status.as_str(),
            stored = report.stored,
            invalid = report.invalid,
            duplicates = report.duplicates,
            "positioning_ingested"
        );
    } else {
        tracing::warn!(
            source = id.as_str(),
            status = status.as_str(),
            failures = state.failures,
            "positioning_source_failed"
        );
    }
    report
}
