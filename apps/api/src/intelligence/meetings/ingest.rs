//! The meeting run: one bank's page, on its slot of the market cron (`worker_entry`).
//!
//! A run reads the bank's state (one row). Within `RECHECK` of a healthy read, or `RETRY` of a
//! failed one, it stops there: no request and no write, which is every run but one a day. Otherwise
//! it asks for the page (conditional on the last validators), reads it, merges its meetings with
//! the past ones stored (`merge`) and writes them with the state in one batch: two rows at most.
//! A page that cannot be fetched, is too large or holds no meeting leaves what was stored.

use std::time::Duration;

use super::{Meeting, merge, page::MeetingSource, store::MeetingStore};
use crate::{
    clock::{DAY, Timestamp, hours},
    intelligence::{
        SourceStatus,
        fetch::{ACCEPT_HTML, FetchRequest, Fetched, SourceTransport, Validators},
        numbers::count,
        source::SourceState,
    },
};

/// How long a healthy read lasts: the pages change a few times a year.
pub const RECHECK: Duration = DAY;
/// How soon a failed read is tried again.
pub const RETRY: Duration = hours(6);
/// Rows a reading run writes: the bank's meetings and its state.
pub const ROWS_PER_RUN: usize = 2;

/// Rows a bank's runs write in a day at most: a reading run every `RETRY` while it fails.
pub const fn rows_per_day() -> usize {
    ROWS_PER_RUN * (DAY.as_secs() / RETRY.as_secs()) as usize
}

/// What one run did, for the log and tests.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MeetingReport {
    /// None when the run stopped before recording one: nothing due, or the store failed.
    pub status: Option<SourceStatus>,
    pub fetched: bool,
    /// Meetings the page listed.
    pub listed: usize,
    pub invalid: usize,
    /// Whether the bank's meetings were written.
    pub stored: bool,
}

/// One run of `source`.
pub async fn run(
    source: &MeetingSource,
    transport: &dyn SourceTransport,
    store: &dyn MeetingStore,
    now: Timestamp,
) -> MeetingReport {
    let id = source.source.id;
    let mut report = MeetingReport::default();
    let Ok(previous) = store.source_state(id).await else {
        tracing::error!(source = id.as_str(), "meetings_state_unreadable");
        return report;
    };
    if let Some(state) = &previous
        && let Some(checked) = state.checked_at
    {
        let wait = if state.status.is_healthy() {
            RECHECK
        } else {
            RETRY
        };
        if now < checked + wait {
            return report;
        }
    }
    let mut state = SourceState::starting(previous, id, now);
    let validators = Validators {
        etag: state.etag.clone(),
        last_modified: state.last_modified.clone(),
    };
    report.fetched = true;
    let request = FetchRequest {
        url: source.page_url,
        accept: ACCEPT_HTML,
        validators: &validators,
        max_bytes: super::page::MAX_BYTES,
    };
    let mut meetings: Option<Vec<Meeting>> = None;
    let status = match transport.get(&request).await {
        Fetched::Unchanged => SourceStatus::Unchanged,
        Fetched::Rejected(_) => SourceStatus::Rejected,
        Fetched::Unreachable => SourceStatus::Unreachable,
        Fetched::Oversized => SourceStatus::Oversized,
        Fetched::Document { body, validators } => {
            let parsed = std::str::from_utf8(&body).map(source.parse).ok();
            match parsed.filter(|parsed| !parsed.meetings.is_empty()) {
                None => SourceStatus::Malformed,
                Some(parsed) => {
                    report.listed = parsed.meetings.len();
                    report.invalid = parsed.invalid;
                    let stored: Vec<Meeting> = match store.meetings().await {
                        Ok(all) => all
                            .into_iter()
                            .filter(|meeting| meeting.bank == source.bank)
                            .collect(),
                        Err(_) => {
                            tracing::error!(source = id.as_str(), "meetings_unreadable");
                            return report;
                        }
                    };
                    let merged = merge(&stored, &parsed.meetings, now.date());
                    if merged != stored {
                        state.changed_at = Some(now);
                        state.day_items = state.day_items.saturating_add(count(merged.len()));
                        meetings = Some(merged);
                    }
                    state.etag = validators.etag;
                    state.last_modified = validators.last_modified;
                    if parsed.invalid > 0 {
                        SourceStatus::Partial
                    } else {
                        SourceStatus::Fresh
                    }
                }
            }
        }
    };
    state.finish(status);
    report.status = Some(status);
    if store
        .save(&state, source.bank, meetings.as_deref())
        .await
        .is_err()
    {
        tracing::error!(source = id.as_str(), "meetings_save_failed");
        report.status = None;
        return report;
    }
    report.stored = meetings.is_some();
    if status.is_healthy() {
        tracing::info!(
            source = id.as_str(),
            status = status.as_str(),
            listed = report.listed,
            invalid = report.invalid,
            stored = report.stored,
            "meetings_read"
        );
    } else {
        tracing::warn!(
            source = id.as_str(),
            status = status.as_str(),
            failures = state.failures,
            "meetings_source_failed"
        );
    }
    report
}
