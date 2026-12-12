//! OpenRouter over the Worker's `fetch` (ADR 0029): one POST a call, bounded in time and bytes,
//! with redirects refused. The bodies and the reading of replies are `ai::openrouter`'s; this only
//! moves bytes. The key is sent as a bearer token and never logged.

use std::time::Duration;

use async_trait::async_trait;
use futures_util::future::{Either, select};
use worker::{
    Delay, Fetch, Headers, Method, Request, RequestInit, RequestRedirect, send::IntoSendFuture,
    wasm_bindgen::JsValue,
};

use crate::ai::{
    CompletionReply, CompletionRequest, DecisionReply, DecisionRequest, ModelError, ModelProvider,
    openrouter::{
        self, COMPLETIONS_URL, DECISIONS_URL, MAX_REPLY_BYTES, REFERER, TITLE, read_completion,
        read_decision,
    },
};

/// A decision model answers in about a second; a stuck one is given up rather than holding the
/// run.
const DECISION_TIMEOUT: Duration = Duration::from_secs(12);
/// A chat model writes a short brief in a few seconds, more when it falls back to another.
const COMPLETION_TIMEOUT: Duration = Duration::from_secs(25);

pub(super) struct WorkerOpenRouter {
    pub(super) api_key: String,
}

impl WorkerOpenRouter {
    /// POSTs `body` to `url` and returns the status and at most `MAX_REPLY_BYTES` of the reply
    /// (one byte more marks it oversized).
    async fn post(
        &self,
        url: &'static str,
        body: String,
        timeout: Duration,
    ) -> Result<(u16, Vec<u8>), ModelError> {
        let authorization = format!("Bearer {}", self.api_key);
        let call = async move {
            let headers = Headers::new();
            headers.set("Authorization", &authorization)?;
            headers.set("Content-Type", "application/json")?;
            headers.set("HTTP-Referer", REFERER)?;
            headers.set("X-OpenRouter-Title", TITLE)?;
            let mut init = RequestInit::new();
            init.with_method(Method::Post)
                .with_headers(headers)
                .with_redirect(RequestRedirect::Manual)
                .with_body(Some(JsValue::from_str(&body)));
            let request = Request::new_with_init(url, &init)?;
            let mut response = Fetch::Request(request).send().await?;
            let status = response.status_code();
            let mut read = Vec::new();
            if (200..300).contains(&status) {
                let mut chunks = response.stream()?;
                while let Some(chunk) = futures_util::StreamExt::next(&mut chunks).await {
                    read.extend(chunk?);
                    if read.len() > MAX_REPLY_BYTES {
                        break;
                    }
                }
            }
            Ok::<_, worker::Error>((status, read))
        };
        let outcome = async {
            let call = std::pin::pin!(call);
            let timer = std::pin::pin!(Delay::from(timeout));
            match select(call, timer).await {
                Either::Left((result, _)) => Some(result),
                Either::Right(_) => None,
            }
        }
        .into_send()
        .await;
        match outcome {
            Some(Ok(read)) => Ok(read),
            Some(Err(_)) => Err(ModelError::Unreachable),
            None => Err(ModelError::Timeout),
        }
    }
}

#[async_trait]
impl ModelProvider for WorkerOpenRouter {
    async fn decide(&self, request: &DecisionRequest) -> Result<DecisionReply, ModelError> {
        let body = openrouter::decision_body(request)?;
        let (status, reply) = self.post(DECISIONS_URL, body, DECISION_TIMEOUT).await?;
        read_decision(request, status, &reply)
    }

    async fn complete(&self, request: &CompletionRequest) -> Result<CompletionReply, ModelError> {
        let body = openrouter::completion_body(request)?;
        let (status, reply) = self.post(COMPLETIONS_URL, body, COMPLETION_TIMEOUT).await?;
        read_completion(request, status, &reply)
    }
}
