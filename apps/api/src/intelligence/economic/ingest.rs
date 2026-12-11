//! Bounded scheduled ingestion of the economic calendar (`Job::EconomicCalendar`, every 6 min).
//!
//! Each run does at most two subrequests:
//! 1. **Active window** (`today - 1d` through `today + 7d`), using conditional GET (`ETag` /
//!    `If-Modified-Since`) so quiet runs return `304 Not Modified` and write zero event rows.
//! 2. **Horizon sweep** (once every `HORIZON_INTERVAL`, advancing one slice per run through
//!    `-30d..-2d`, `+8d..+21d`, `+22d..+40d`, `+41d..+60d`), tracked via `HorizonCursor` in
//!    `intel_sources.cursor` so multi-month navigation is always populated without exceeding
//!    per-run CPU or daily write caps.

use std::time::Duration;

use super::{
    StoredEconomicEvent,
    feed::{EconomicFeed, MAX_FEED_BYTES, parse_events, span_url},
    store::EconomicStore,
};
use crate::{
    clock::{Timestamp, days, hours},
    intelligence::{
        SourceStatus,
        fetch::{ACCEPT_JSON, FetchRequest, Fetched, SourceTransport, Validators},
        numbers::count,
        source::{Cursor, SourceState},
    },
};

/// Maximum occurrences upserted in one scheduled run.
pub const MAX_EVENTS_PER_RUN: usize = 1_000;
/// Maximum occurrences counted per UTC day across all runs.
pub const MAX_EVENTS_PER_DAY: u32 = 2_000;
/// Worst-case D1 rows written per inserted/updated occurrence (1 table row + 2 index delete/insert).
pub const ROWS_PER_EVENT: usize = 5;
/// How often a full horizon sweep runs.
pub const HORIZON_INTERVAL: Duration = hours(6);
/// Retention period for stored economic events, expired by the daily cleanup.
pub const RETENTION: Duration = days(365);

/// Active window offsets relative to `today`: yesterday through a week ahead.
const ACTIVE_FROM_DAYS: i64 = -1;
const ACTIVE_TO_DAYS: i64 = 7;

/// Horizon slices swept one per run when a sweep is due.
const HORIZON_SLICES: [(i64, i64); 4] = [(-30, -2), (8, 21), (22, 40), (41, 60)];

/// Worst-case D1 rows written per day by economic calendar runs (`tests/write_budget.rs`).
pub const fn rows_per_day(runs: usize) -> usize {
    MAX_EVENTS_PER_DAY as usize * ROWS_PER_EVENT + runs
}

/// Progress of the horizon sweep stored in `intel_sources.cursor` as `<step>:<last_done_ms>`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct HorizonCursor {
    /// Next slice index in `0..HORIZON_SLICES.len()`, or `HORIZON_SLICES.len()` when idle.
    next_slice: usize,
    /// When the last full sweep completed (0 if never).
    completed_ms: i64,
}

impl HorizonCursor {
    fn idle(completed: Timestamp) -> Self {
        Self {
            next_slice: HORIZON_SLICES.len(),
            completed_ms: completed.unix_ms(),
        }
    }

    fn due_slice(self, now: Timestamp) -> Option<usize> {
        if self.next_slice < HORIZON_SLICES.len() {
            return Some(self.next_slice);
        }
        let completed = Timestamp::from_unix_ms(self.completed_ms);
        (self.completed_ms == 0 || now >= completed + HORIZON_INTERVAL).then_some(0)
    }

    fn advance(self, slice: usize, now: Timestamp) -> Self {
        let next = slice + 1;
        if next >= HORIZON_SLICES.len() {
            Self::idle(now)
        } else {
            Self {
                next_slice: next,
                completed_ms: self.completed_ms,
            }
        }
    }
}

impl Cursor for HorizonCursor {
    fn write(&self) -> String {
        format!("{}:{}", self.next_slice, self.completed_ms)
    }

    fn read(stored: &str) -> Option<Self> {
        let (slice, completed) = stored.split_once(':')?;
        let next_slice: usize = slice.parse().ok()?;
        let completed_ms: i64 = completed.parse().ok()?;
        (next_slice <= HORIZON_SLICES.len()).then_some(Self {
            next_slice,
            completed_ms,
        })
    }
}

/// Outcome of one ingestion run, for logs and tests.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct EconomicReport {
    pub status: Option<SourceStatus>,
    pub fetched_active: bool,
    pub fetched_horizon: bool,
    pub stored: usize,
    pub invalid: usize,
}

/// Runs one bounded economic calendar ingestion pass.
pub async fn run(
    feed: &EconomicFeed,
    transport: &dyn SourceTransport,
    store: &dyn EconomicStore,
    now: Timestamp,
) -> EconomicReport {
    let id = feed.source.id;
    let mut report = EconomicReport::default();
    let Ok(previous) = store.source_state(id).await else {
        tracing::error!(source = id.as_str(), "economic_state_unreadable");
        return report;
    };
    let mut state = SourceState::starting(previous, id, now);
    let room = state.room(MAX_EVENTS_PER_DAY) as usize;
    if room == 0 {
        state.finish(SourceStatus::Unchanged);
        report.status = Some(SourceStatus::Unchanged);
        if store.save(&state, &[]).await.is_err() {
            tracing::error!(source = id.as_str(), "economic_save_failed");
            report.status = None;
        }
        return report;
    }

    let today = now.date();
    let active_url = span_url(
        feed,
        today.add_days(ACTIVE_FROM_DAYS),
        today.add_days(ACTIVE_TO_DAYS),
    );
    let validators = Validators {
        etag: state.etag.clone(),
        last_modified: state.last_modified.clone(),
    };
    let active_req = FetchRequest {
        url: &active_url,
        accept: ACCEPT_JSON,
        validators: &validators,
        max_bytes: MAX_FEED_BYTES,
    };
    report.fetched_active = true;

    let mut to_store: Vec<StoredEconomicEvent> = Vec::new();
    let mut status = match transport.get(&active_req).await {
        Fetched::Unchanged => SourceStatus::Unchanged,
        Fetched::Rejected(_) => SourceStatus::Rejected,
        Fetched::Unreachable => SourceStatus::Unreachable,
        Fetched::Oversized => SourceStatus::Oversized,
        Fetched::Document { body, validators } => match parse_events(&body) {
            Err(_) => SourceStatus::Malformed,
            Ok(parsed) => {
                report.invalid += parsed.invalid;
                state.etag = validators.etag;
                state.last_modified = validators.last_modified;
                to_store.extend(parsed.events);
                if parsed.invalid > 0 {
                    SourceStatus::Partial
                } else {
                    SourceStatus::Fresh
                }
            }
        },
    };

    // Advance one horizon slice if active read was healthy and a sweep is due.
    let cursor = state.cursor::<HorizonCursor>().unwrap_or(HorizonCursor {
        next_slice: 0,
        completed_ms: 0,
    });
    if status.is_healthy()
        && let Some(slice) = cursor.due_slice(now)
    {
        let (from_offset, to_offset) = HORIZON_SLICES[slice];
        let horizon_url = span_url(feed, today.add_days(from_offset), today.add_days(to_offset));
        let no_validators = Validators::default();
        let horizon_req = FetchRequest {
            url: &horizon_url,
            accept: ACCEPT_JSON,
            validators: &no_validators,
            max_bytes: MAX_FEED_BYTES,
        };
        report.fetched_horizon = true;
        match transport.get(&horizon_req).await {
            Fetched::Document { body, .. } => match parse_events(&body) {
                Ok(parsed) => {
                    report.invalid += parsed.invalid;
                    for event in parsed.events {
                        if !to_store.iter().any(|existing| existing.id == event.id) {
                            to_store.push(event);
                        }
                    }
                    state.set_cursor(&cursor.advance(slice, now));
                    if parsed.invalid > 0 {
                        status = SourceStatus::Partial;
                    } else if status == SourceStatus::Unchanged && !to_store.is_empty() {
                        status = SourceStatus::Fresh;
                    }
                }
                Err(_) => {
                    status = SourceStatus::Partial;
                }
            },
            Fetched::Unchanged => {
                state.set_cursor(&cursor.advance(slice, now));
            }
            Fetched::Rejected(_) | Fetched::Unreachable | Fetched::Oversized => {
                // Keep the slice cursor where it is so the next run retries it.
                if status == SourceStatus::Unchanged {
                    status = SourceStatus::Partial;
                }
            }
        }
    }

    let cap = room.min(MAX_EVENTS_PER_RUN);
    to_store.truncate(cap);
    if !to_store.is_empty() {
        state.changed_at = Some(now);
        state.day_items = state.day_items.saturating_add(count(to_store.len()));
    }
    state.finish(status);
    report.status = Some(status);
    report.stored = to_store.len();

    if store.save(&state, &to_store).await.is_err() {
        tracing::error!(source = id.as_str(), "economic_save_failed");
        report.status = None;
        report.stored = 0;
        return report;
    }

    if status.is_healthy() {
        tracing::info!(
            source = id.as_str(),
            status = status.as_str(),
            stored = report.stored,
            invalid = report.invalid,
            horizon = report.fetched_horizon,
            "economic_calendar_ingested"
        );
    } else {
        tracing::warn!(
            source = id.as_str(),
            status = status.as_str(),
            failures = state.failures,
            "economic_calendar_source_failed"
        );
    }
    report
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        clock::{CivilDate, Clock},
        intelligence::economic::{feed::BIQUOTE, store::MemoryEconomicStore},
        mock::economic::MockEconomicCalendar,
    };

    struct Still(Timestamp);
    impl Clock for Still {
        fn now(&self) -> Timestamp {
            self.0
        }
    }

    #[tokio::test]
    async fn active_and_horizon_sync_in_bounded_runs_and_rests() {
        let now = CivilDate::new(2026, 12, 11).midnight() + hours(12);
        let clock = std::sync::Arc::new(Still(now));
        let transport = MockEconomicCalendar::new(clock);
        let store = MemoryEconomicStore::default();

        // First four runs sweep the 4 horizon slices cleanly.
        for _ in 0..HORIZON_SLICES.len() {
            let report = run(&BIQUOTE, &transport, &store, now).await;
            assert_eq!(report.status, Some(SourceStatus::Fresh));
            assert!(report.fetched_active);
            assert!(report.fetched_horizon);
        }
        assert!(store.count() > 10);

        // Next run within HORIZON_INTERVAL skips horizon sweep.
        let quiet = run(&BIQUOTE, &transport, &store, now + hours(1)).await;
        assert!(quiet.fetched_active);
        assert!(!quiet.fetched_horizon);

        // After HORIZON_INTERVAL, horizon sweep runs again.
        let again = run(
            &BIQUOTE,
            &transport,
            &store,
            now + HORIZON_INTERVAL + hours(1),
        )
        .await;
        assert!(again.fetched_horizon);
    }
}
