//! Fetched Intelligence sources (news feeds, positioning reports) over the Worker's `fetch`: a
//! conditional GET, bounded in time and bytes.

use std::time::Duration;

use async_trait::async_trait;
use futures_util::future::{Either, select};
use worker::{
    Delay, Fetch, Headers, Method, Request, RequestInit, RequestRedirect, send::IntoSendFuture,
};

use crate::intelligence::fetch::{FetchRequest, Fetched, SourceTransport, Validators};

/// A feed answers in about a second; a stuck one ends the run rather than holding it.
const FEED_TIMEOUT: Duration = Duration::from_secs(8);
/// Longest validator kept; anything longer is not sent back.
const MAX_VALIDATOR_BYTES: usize = 256;

pub(super) struct WorkerFeed;

fn validator(value: Option<String>) -> Option<String> {
    value.filter(|value| {
        value.len() <= MAX_VALIDATOR_BYTES && value.bytes().all(|byte| (0x20..0x7f).contains(&byte))
    })
}

#[async_trait]
impl SourceTransport for WorkerFeed {
    async fn get(&self, request: &FetchRequest<'_>) -> Fetched {
        let url = request.url.to_owned();
        let validators = request.validators.clone();
        let accept = request.accept;
        let max_bytes = request.max_bytes;
        let read = async move {
            let headers = Headers::new();
            headers.set("Accept", accept)?;
            headers.set("User-Agent", "dexera-api (+https://usedexera.com)")?;
            if let Some(etag) = &validators.etag {
                headers.set("If-None-Match", etag)?;
            }
            if let Some(modified) = &validators.last_modified {
                headers.set("If-Modified-Since", modified)?;
            }
            let mut init = RequestInit::new();
            // A redirect could leave the source's host; it is refused as a rejection.
            init.with_method(Method::Get)
                .with_headers(headers)
                .with_redirect(RequestRedirect::Manual);
            let request = Request::new_with_init(&url, &init)?;
            let mut response = Fetch::Request(request).send().await?;
            let status = response.status_code();
            if status == 304 {
                return Ok(Fetched::Unchanged);
            }
            if !(200..300).contains(&status) {
                return Ok(Fetched::Rejected(status));
            }
            let declared = response
                .headers()
                .get("Content-Length")?
                .and_then(|length| length.parse::<usize>().ok());
            if declared.is_some_and(|length| length > max_bytes) {
                return Ok(Fetched::Oversized);
            }
            let found = Validators {
                etag: validator(response.headers().get("ETag")?),
                last_modified: validator(response.headers().get("Last-Modified")?),
            };
            let mut body = Vec::new();
            let mut chunks = response.stream()?;
            while let Some(chunk) = futures_util::StreamExt::next(&mut chunks).await {
                body.extend(chunk?);
                if body.len() > max_bytes {
                    return Ok(Fetched::Oversized);
                }
            }
            Ok::<_, worker::Error>(Fetched::Document {
                body,
                validators: found,
            })
        };
        let outcome = async {
            let read = std::pin::pin!(read);
            let timeout = std::pin::pin!(Delay::from(FEED_TIMEOUT));
            match select(read, timeout).await {
                Either::Left((result, _)) => Some(result),
                Either::Right(_) => None,
            }
        }
        .into_send()
        .await;
        match outcome {
            Some(Ok(fetched)) => {
                if let Fetched::Rejected(status) = fetched {
                    tracing::warn!(status, "source_fetch_rejected");
                }
                fetched
            }
            Some(Err(_)) => {
                tracing::warn!("source_fetch_unreachable");
                Fetched::Unreachable
            }
            None => {
                tracing::warn!("source_fetch_timeout");
                Fetched::Unreachable
            }
        }
    }
}
