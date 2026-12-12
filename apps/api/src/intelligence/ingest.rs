//! The news ingester: one bounded run per feed source, on its own cron (`worker_entry`).
//!
//! A run reads the source's state (one row), fetches its document once, conditionally, with the
//! validators of the last document it read, so an unchanged feed answers 304 and costs no
//! parsing. A changed one is read strictly (`source::parse`), its items' ids are looked up in one
//! query, and only new items go through the pipeline, at most `MAX_NEW_PER_RUN`. The new
//! articles and the source's state are written in one batch. A run therefore makes one fetch and
//! at most three statements, and writes a bounded number of rows (`rows_per_run`).
//!
//! Failures are recorded on the source and logged by event name only; the next run retries.
//! Nothing from the document reaches the log.

use super::{
    NewsArticle, Pipeline, Provenance, SourceStatus,
    classify::MAX_CATEGORIES,
    fetch::{ACCEPT_FEED, FetchRequest, Fetched, SourceTransport, Validators},
    impact::{MAX_IMPACTS, named_markets},
    model::{Classified, StoryInput, Written},
    rss::{DESCRIPTION_BYTES, plain_text},
    source::{FeedSource, SourceState},
    store::NewsStore,
    text::Words,
};
use crate::clock::Timestamp;

/// New articles one run stores, at most, which bounds its CPU time: reading an item costs about
/// 0.15 ms natively, a few times that in the Worker, and a run that stored a few used about 30 ms
/// in production. Ten fitted the free plan's 10 ms; twenty stay far under the API's 750 ms
/// ceiling (ADR 0022). A busy hour adds a handful a run; a first run, or one after an outage,
/// takes the newest twenty and the next runs the rest.
pub const MAX_NEW_PER_RUN: usize = 20;

/// Articles one source stores in a UTC day, at most. investingLive publishes about 100 to 200 on
/// a weekday; the cap stops a feed whose ids keep changing from filling D1's daily writes.
pub const MAX_ARTICLES_PER_DAY: u32 = 300;

/// Rows one article writes at most, indexes included (D1 counts both): the article and its two
/// indexes, then each category and impact with its time index.
pub const fn rows_per_article() -> usize {
    3 + 2 * MAX_CATEGORIES + 2 * MAX_IMPACTS
}

/// Rows one source writes in a day at most: its capped articles, and its state once a run.
pub const fn rows_per_day(runs_per_day: usize) -> usize {
    MAX_ARTICLES_PER_DAY as usize * rows_per_article() + runs_per_day
}

/// What one run did, for the log and tests.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct IngestReport {
    pub status: Option<SourceStatus>,
    /// Items read from the document.
    pub items: usize,
    /// Articles stored.
    pub stored: usize,
    /// Items left without a valid title, link or date.
    pub invalid: usize,
    /// Items too old, or from a section that is not news.
    pub skipped: usize,
    /// Items already stored, or repeated in the document.
    pub duplicates: usize,
    /// Items a field of which was cut at its cap.
    pub truncated: usize,
    /// New items left for the next run.
    pub deferred: usize,
    /// The document held more items than are read.
    pub more: bool,
}

/// One run for `source`.
pub async fn run(
    feed: &FeedSource,
    transport: &dyn SourceTransport,
    store: &dyn NewsStore,
    pipeline: &Pipeline,
    now: Timestamp,
) -> IngestReport {
    let source = &feed.source;
    let mut report = IngestReport::default();
    let Ok(previous) = store.source_state(source.id).await else {
        tracing::error!(source = source.id.as_str(), "news_state_unreadable");
        return report;
    };
    let mut state = SourceState::starting(previous, source.id, now);
    let room = (state.room(MAX_ARTICLES_PER_DAY) as usize).min(MAX_NEW_PER_RUN);
    let validators = Validators {
        etag: state.etag.clone(),
        last_modified: state.last_modified.clone(),
    };
    let mut articles = Vec::new();
    let request = FetchRequest {
        url: feed.feed_url,
        accept: ACCEPT_FEED,
        validators: &validators,
        max_bytes: feed.max_bytes,
    };
    let status = match transport.get(&request).await {
        Fetched::Unchanged => SourceStatus::Unchanged,
        Fetched::Rejected(_) => SourceStatus::Rejected,
        Fetched::Unreachable => SourceStatus::Unreachable,
        Fetched::Oversized => SourceStatus::Oversized,
        Fetched::Document { body, validators } => {
            match read(feed, store, pipeline, body, now, room, &mut report).await {
                Ok(Some(new)) => {
                    // A document only partly stored is read whole again next run.
                    let complete = report.deferred == 0;
                    state.etag = validators.etag.filter(|_| complete);
                    state.last_modified = validators.last_modified.filter(|_| complete);
                    articles = new;
                    SourceStatus::Fresh
                }
                Ok(None) => {
                    state.etag = None;
                    state.last_modified = None;
                    SourceStatus::Malformed
                }
                Err(()) => return report,
            }
        }
    };
    state.finish(status);
    if !articles.is_empty() {
        state.changed_at = Some(now);
    }
    report.status = Some(status);
    match store.save(&state, &articles).await {
        Ok(stored) => report.stored = stored,
        Err(_) => {
            tracing::error!(source = source.id.as_str(), "news_save_failed");
            return report;
        }
    }
    let event_status = status.as_str();
    if status.is_healthy() {
        tracing::info!(
            source = source.id.as_str(),
            status = event_status,
            items = report.items,
            stored = report.stored,
            invalid = report.invalid,
            skipped = report.skipped,
            duplicates = report.duplicates,
            truncated = report.truncated,
            deferred = report.deferred,
            more = report.more,
            "news_ingested"
        );
    } else {
        tracing::warn!(
            source = source.id.as_str(),
            status = event_status,
            failures = state.failures,
            "news_source_failed"
        );
    }
    report
}

/// Reads a fetched document into new articles. `Ok(None)` when it is not a feed Dexera reads;
/// `Err` when the store could not be asked which items are new.
async fn read(
    feed: &FeedSource,
    store: &dyn NewsStore,
    pipeline: &Pipeline,
    body: Vec<u8>,
    now: Timestamp,
    room: usize,
    report: &mut IngestReport,
) -> Result<Option<Vec<NewsArticle>>, ()> {
    let Ok(document) = String::from_utf8(body) else {
        return Ok(None);
    };
    let source = &feed.source;
    let Ok(parsed) = feed.parse(&document, now) else {
        return Ok(None);
    };
    drop(document);
    report.items = parsed.items.len() + parsed.invalid + parsed.skipped + parsed.duplicates;
    report.invalid = parsed.invalid;
    report.skipped = parsed.skipped;
    report.duplicates = parsed.duplicates;
    report.truncated = parsed.truncated;
    report.more = parsed.more;
    let ids: Vec<_> = parsed.items.iter().map(|item| item.id.clone()).collect();
    let Ok(known) = store.known(&ids).await else {
        tracing::error!(source = source.id.as_str(), "news_known_unreadable");
        return Err(());
    };
    report.duplicates += known.len();
    let mut new: Vec<_> = parsed
        .items
        .into_iter()
        .filter(|item| !known.contains(&item.id))
        .collect();
    // Newest first, so a run that cannot take them all keeps the freshest.
    new.sort_by_key(|item| std::cmp::Reverse(item.published_at));
    let new_count = new.len();
    let mut articles = Vec::with_capacity(new.len().min(room));
    for (index, item) in new.into_iter().enumerate() {
        // Room goes to items the rewriter can present: one it cannot is never stored, so it would
        // otherwise come back as new and take a place every run.
        if articles.len() == room {
            report.deferred = new_count - index;
            break;
        }
        // An item the rewriter cannot present is dropped before any model reads it, so it never
        // spends the day's model calls, run after run.
        if !pipeline.rewriter.presents(&item.title) {
            report.invalid += 1;
            continue;
        }
        // The story's text, for this run only. Article text fetched from the page would replace
        // it here, for a source whose licence allows it, before every stage reads it.
        let text = plain_text(&item.body, DESCRIPTION_BYTES);
        let words = Words::new(&item.title, &item.section_text, &text);
        let keyword = pipeline.classifier.classify(&words, item.section);
        let story = StoryInput {
            headline: &item.title,
            section: &item.section_text,
            text: &text,
        };
        let classified = match &pipeline.models {
            Some(models) => {
                models
                    .classify(
                        feed,
                        &story,
                        &named_markets(&words),
                        keyword,
                        pipeline.classifier.version(),
                    )
                    .await
            }
            None => Classified {
                classification: keyword,
                version: pipeline.classifier.version().to_owned(),
                rejected: Vec::new(),
            },
        };
        let classification = classified.classification;
        // A named market the classifier model found to be a word used in another sense is not
        // one the story names.
        let impacts = pipeline
            .impact
            .assess(&words, &classification, &classified.rejected);
        let Some(brief) = pipeline
            .rewriter
            .rewrite(&item.title, &classification, &impacts)
        else {
            report.invalid += 1;
            continue;
        };
        let written = match &pipeline.models {
            Some(models) => {
                models
                    .rewrite(
                        feed,
                        &story,
                        &classification,
                        &impacts,
                        brief,
                        pipeline.rewriter.version(),
                    )
                    .await
            }
            None => Written {
                brief,
                version: pipeline.rewriter.version().to_owned(),
            },
        };
        let brief = written.brief;
        drop(text);
        articles.push(NewsArticle {
            id: item.id,
            source: feed.feed,
            url: item.url,
            headline: brief.headline,
            summary: brief.summary,
            author: item.author,
            section: (!item.section_text.is_empty()).then_some(item.section_text),
            published_at_ms: item.published_at,
            ingested_at_ms: now,
            categories: classification.categories,
            impacts,
            terms: classification
                .terms
                .iter()
                .map(|term| (*term).to_owned())
                .collect(),
            provenance: Provenance {
                classifier: classified.version,
                rewriter: written.version,
                impact_model: pipeline.impact.version().to_owned(),
                stored: feed.stores.to_vec(),
            },
        });
    }
    Ok(Some(articles))
}
