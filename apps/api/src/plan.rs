//! Cloudflare's free plan, as far as the code is held to it, and what open streams and the
//! ingester read of it. `manifest` is exported (`contracts/reads.json`), so the harness that
//! prices a day of reads restates none of it.
//! <https://developers.cloudflare.com/d1/platform/limits/>
//! <https://developers.cloudflare.com/workers/platform/limits/>

use serde_json::{Value, json};

use crate::{
    alerts, chat, intelligence, market::hyperliquid::sync, moderation, sql, sse, wallets,
    watchlists,
};

/// D1 queries one invocation may make; the rest fail. A batch counts as one.
pub const QUERIES_PER_INVOCATION: u32 = 50;
/// Requests to other services one invocation may make; the rest fail.
pub const FETCHES_PER_INVOCATION: u32 = 50;
/// Rows every database of the account together may read in a day.
pub const ROWS_READ_PER_DAY: u64 = 5_000_000;
/// Requests every Worker of the account together may take in a day.
pub const REQUESTS_PER_DAY: u64 = 100_000;

/// The plan, how open streams are paced and the statements they and the ingester repeat.
pub fn manifest() -> Value {
    json!({
        "rows_read_per_day": ROWS_READ_PER_DAY,
        "requests_per_day": REQUESTS_PER_DAY,
        "check_seconds": sse::HEARTBEAT.as_secs(),
        "alerts": {
            "poll_seconds": alerts::RHYTHM.quiet.as_secs(),
            "shortest_seconds": alerts::SHORTEST_STREAM.as_secs(),
            "batch": alerts::STREAM_BATCH,
        },
        "room": {
            "poll_seconds": chat::RHYTHM.quiet.as_secs(),
            "typing_every": chat::TYPING_EVERY,
            "shortest_seconds": chat::SHORTEST_STREAM.as_secs(),
            "typists": chat::store::MAX_TYPISTS_READ,
        },
        "watchlist": {
            "poll_seconds": watchlists::PRICE_POLL.as_secs(),
            "shortest_seconds": watchlists::SHORTEST_STREAM.as_secs(),
            "shortest_blind_seconds": watchlists::SHORTEST_BLIND_STREAM.as_secs(),
        },
        "ingester": { "due_per_interval": sync::DUE_PER_INTERVAL },
        "news": {
            "articles_per_day": intelligence::ingest::MAX_ARTICLES_PER_DAY,
            "rows_per_article": intelligence::ingest::rows_per_article(),
            "page": intelligence::MAX_PAGE,
            "overview_rows": intelligence::store::MAX_OVERVIEW_ROWS,
            "overview_ttl_seconds": intelligence::OVERVIEW_TTL.as_secs(),
        },
        "context": {
            "positioning_rows_per_run": intelligence::positioning::report::ROWS_PER_RUN,
            "positioning_rows_per_day": intelligence::positioning::MAX_ROWS_PER_DAY,
            "positioning_read_rows": intelligence::positioning::store::MAX_ROWS,
            "stats_rows_per_run": intelligence::stats::ingest::ROWS_PER_RUN,
            "stats_read_rows": intelligence::lexicon::MAX_MARKET_ROWS,
            "funding_rows_per_run": intelligence::funding::ingest::ROWS_PER_RUN,
            "funding_read_rows": intelligence::lexicon::MAX_MARKET_ROWS,
            "meetings_rows_per_run": intelligence::meetings::ingest::ROWS_PER_RUN,
            "meetings_read_rows": intelligence::meetings::MAX_BANKS,
            "cache_seconds": intelligence::CONTEXT_TTL.as_secs(),
        },
        "statements": sql::REPEATED
            .iter()
            .chain(&moderation::sql::EXPORTED)
            .chain(&moderation::report_sql::EXPORTED)
            .chain(&moderation::block_sql::EXPORTED)
            .chain(&wallets::sql::EXPORTED)
            .chain(&intelligence::sql::EXPORTED)
            .map(|(name, statement)| ((*name).to_owned(), json!(statement)))
            .collect::<serde_json::Map<_, _>>(),
    })
}
