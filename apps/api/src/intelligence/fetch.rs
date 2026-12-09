//! How every fetched source is read: one bounded GET, conditional when the source sent
//! validators, behind a trait so tests and offline development answer it themselves
//! (`mock::news`, `mock::positioning`). The Worker's adapter is `worker_entry::feed`.

use async_trait::async_trait;

/// The validators a conditional request sends.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Validators {
    pub etag: Option<String>,
    pub last_modified: Option<String>,
}

/// One fetch: where, what kind of document, the validators of the last one, and the most bytes
/// read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchRequest<'a> {
    pub url: &'a str,
    /// The `Accept` header.
    pub accept: &'static str,
    pub validators: &'a Validators,
    pub max_bytes: usize,
}

/// `Accept` for a feed.
pub const ACCEPT_FEED: &str = "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8";
/// `Accept` for a web page.
pub const ACCEPT_HTML: &str = "text/html, application/xhtml+xml;q=0.9";
/// `Accept` for a JSON report.
pub const ACCEPT_JSON: &str = "application/json";

/// What a fetch got.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fetched {
    Document {
        body: Vec<u8>,
        validators: Validators,
    },
    /// 304: nothing changed since the validators.
    Unchanged,
    /// Any other status that is not a success.
    Rejected(u16),
    /// No connection, or no answer in time.
    Unreachable,
    /// The document was larger than the source allows; reading stopped there.
    Oversized,
}

/// Fetches a source's document. The Worker uses `fetch` with a timeout, refusing redirects.
#[async_trait]
pub trait SourceTransport: Send + Sync {
    async fn get(&self, request: &FetchRequest<'_>) -> Fetched;
}
