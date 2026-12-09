//! Contextual assistant: answers questions about the instrument on screen and cites evidence.
//!
//! Replies stream as server-sent events, in the order a model with tools produces them:
//! reasoning and tool calls while it gathers evidence, then citations, then text deltas that
//! reference them as `[n]`, then `done`. Reasoning is shown apart from the reply and is never
//! cited. Conversations are not stored; the client sends recent history
//! with each question. People can attach their own account data (latest trade, open positions
//! and orders, portfolio) to a question; the client names the kinds and the API reads them for
//! the signed-in account. The assistant explains evidence and never gives buy or sell signals,
//! and nothing it returns can grant execution authority. The only provider today is the local
//! mock (`crate::mock::assistant`).

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::HeaderMap,
    response::Response,
};
use futures_util::{StreamExt, stream::BoxStream};
use serde::{Deserialize, Serialize};
use strum::VariantArray;
use utoipa::ToSchema;

use crate::{
    AppState, auth,
    clock::Timestamp,
    error::{ApiError, ErrorBody, ErrorResponse},
    limits::Action,
    market::{Instrument, InstrumentId, Interval},
    sse,
    store::AccountId,
};

pub const MAX_MESSAGES: usize = 20;
pub const MAX_MESSAGE_CHARS: usize = 2_000;
/// Every kind once.
pub const MAX_ATTACHMENTS: usize = AssistantAttachment::ALL.len();
/// Holds the largest valid request: twenty messages of 2,000 characters at the worst JSON
/// encoding of 6 bytes per character (a `\u001f` escape), plus the context.
pub const BODY_LIMIT_BYTES: usize = 256 * 1024;
/// Upper bound on events in one reply, whatever the provider does.
pub const MAX_REPLY_EVENTS: usize = 4_000;
const STREAM_RETRY: std::time::Duration = std::time::Duration::from_secs(5);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ChatRole {
    User,
    Assistant,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ChatMessage {
    pub role: ChatRole,
    #[schema(min_length = 1, max_length = 2000)]
    pub content: String,
}

/// What the person is looking at when they ask.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct AssistantContext {
    instrument: InstrumentId,
    interval: Interval,
}

/// Account data the person attaches to a question. The client names the kind only: the API
/// reads it for the signed-in account, so a request can never attach another account's data.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema, VariantArray)]
#[serde(rename_all = "snake_case")]
pub enum AssistantAttachment {
    LatestTrade,
    OpenPositions,
    OpenOrders,
    Portfolio,
}

impl AssistantAttachment {
    /// Every kind, in menu order: the variants in declaration order.
    pub const ALL: &[Self] = Self::VARIANTS;
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct AssistantRequest {
    /// Oldest first, ending with the person's question.
    #[schema(min_items = 1, max_items = 20)]
    messages: Vec<ChatMessage>,
    context: AssistantContext,
    /// Account data attached to the question, each kind at most once.
    // Utoipa takes literals and marks only sets unique; a test holds both to the constants.
    #[serde(default)]
    #[schema(value_type = BTreeSet<AssistantAttachment>, max_items = 4)]
    attachments: Vec<AssistantAttachment>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum EvidenceKind {
    MarketData,
    News,
    /// The person's own account data, which they attached.
    Account,
}

/// A piece of evidence the reply cites as `[id]`.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct Citation {
    #[schema(minimum = 1)]
    pub id: u32,
    pub kind: EvidenceKind,
    pub title: String,
    /// Publisher or dataset.
    pub source: String,
    /// When the evidence was published or observed.
    pub observed_at_ms: Timestamp,
    /// The source's page. Only `https` links are sent; the API drops any other.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

/// Longest citation link passed on.
const MAX_URL_BYTES: usize = 2_048;

/// True for a link that is safe to open from a reply: `https`, bounded, and free of whitespace
/// or control characters. Provider output is untrusted, so anything else is dropped.
fn safe_url(url: &str) -> bool {
    url.len() <= MAX_URL_BYTES
        && url
            .get(..8)
            .is_some_and(|scheme| scheme.eq_ignore_ascii_case("https://"))
        && url.len() > 8
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// Removes citation links that fail `safe_url`; every other event passes unchanged.
fn sanitize(mut event: AssistantEvent) -> AssistantEvent {
    if let AssistantEvent::Citation { citation } = &mut event
        && citation.url.as_deref().is_some_and(|url| !safe_url(url))
    {
        tracing::warn!(id = citation.id, "assistant_citation_url_dropped");
        citation.url = None;
    }
    event
}

/// Evidence-gathering tools the assistant can call.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ToolName {
    MarketCandles,
    MarketTicker,
    NewsSearch,
    /// Reads account data the person attached.
    AccountData,
}

/// A tool call the assistant started.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct ToolCall {
    /// Unique within the reply; `tool_finished` refers to it.
    #[schema(minimum = 1)]
    pub id: u32,
    pub name: ToolName,
    /// What the call does, for people, such as "Reading 48 1h candles".
    pub label: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ToolStatus {
    Completed,
    Failed,
}

/// Why the assistant declined part of a question.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum DeclineReason {
    /// The question asked whether to buy or sell, or where to enter or exit.
    TradeSignal,
}

/// One server-sent event of `POST /v1/assistant/replies`.
#[derive(Debug, Serialize, ToSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AssistantEvent {
    /// The next piece of the assistant's reasoning. Concatenate in order.
    Reasoning {
        text: String,
    },
    /// A tool call started.
    ToolStarted {
        tool: ToolCall,
    },
    /// The tool call `id` ended. `summary` describes the result for people.
    ToolFinished {
        id: u32,
        status: ToolStatus,
        summary: String,
    },
    Citation {
        citation: Citation,
    },
    /// The assistant declined part of the question and answers the rest with evidence. Sent
    /// before the reply text, at most once.
    Declined {
        reason: DeclineReason,
    },
    /// The next piece of reply text. Concatenate deltas in order.
    Delta {
        text: String,
    },
    /// The reply is complete.
    Done {},
    /// The reply failed; the stream ends after this event.
    Error {
        error: ErrorBody,
    },
}

/// A validated question with its context.
#[derive(Debug, Clone)]
pub struct Conversation {
    pub messages: Vec<ChatMessage>,
    pub instrument: Instrument,
    pub interval: Interval,
    /// The signed-in account asking; attachments are read for it alone.
    pub account: AccountId,
    pub attachments: Vec<AssistantAttachment>,
}

impl Conversation {
    /// The question being answered: the last message, which is always the person's.
    pub fn question(&self) -> &str {
        self.messages
            .last()
            .map_or("", |message| message.content.as_str())
    }
}

pub trait Assistant: Send + Sync {
    /// Streams one reply. It ends with `Done` or `Error`.
    fn reply(&self, conversation: Conversation) -> BoxStream<'static, AssistantEvent>;
}

fn valid_messages(messages: &[ChatMessage]) -> bool {
    (1..=MAX_MESSAGES).contains(&messages.len())
        && messages.iter().all(|message| {
            !message.content.trim().is_empty()
                && message.content.chars().count() <= MAX_MESSAGE_CHARS
        })
        && messages
            .last()
            .is_some_and(|message| message.role == ChatRole::User)
}

/// Each kind once. The length check comes first, so a long list is rejected without
/// comparing its items.
fn valid_attachments(attachments: &[AssistantAttachment]) -> bool {
    attachments.len() <= MAX_ATTACHMENTS
        && attachments
            .iter()
            .enumerate()
            .all(|(index, kind)| !attachments[..index].contains(kind))
}

/// Answers the last question about the instrument in context, streaming cited evidence and
/// text. Requires a session.
#[utoipa::path(
    post,
    path = "/v1/assistant/replies",
    tag = "assistant",
    security(("session" = [])),
    request_body = AssistantRequest,
    responses(
        (status = 200, description = "An event stream; each `data:` line is one AssistantEvent", body = AssistantEvent, content_type = "text/event-stream"),
        (status = 400, description = "Malformed request, a repeated attachment, or the last message is not the person's", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "Unknown instrument", body = ErrorResponse),
        (status = 503, description = "The assistant or market data is unavailable", body = ErrorResponse)
    )
)]
pub async fn reply(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<AssistantRequest>, JsonRejection>,
) -> Result<Response, ApiError> {
    let session = auth::authenticate(&state, &headers).await?;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    if !valid_messages(&body.messages) || !valid_attachments(&body.attachments) {
        return Err(ApiError::InvalidRequest);
    }
    let assistant = state.assistant()?;
    state.spend(Action::AssistantReply, session.account.id, 1)?;
    let instrument = state
        .market()?
        .instrument(&body.context.instrument)
        .await?
        .ok_or(ApiError::UnknownInstrument)?;
    tracing::info!(
        messages = body.messages.len(),
        attachments = body.attachments.len(),
        "assistant_reply_started"
    );
    let events = assistant
        .reply(Conversation {
            messages: body.messages,
            instrument,
            interval: body.context.interval,
            account: session.account.id,
            attachments: body.attachments,
        })
        .take(MAX_REPLY_EVENTS)
        .map(sanitize);
    Ok(sse::response(events, STREAM_RETRY))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(role: ChatRole, content: &str) -> ChatMessage {
        ChatMessage {
            role,
            content: content.to_owned(),
        }
    }

    #[test]
    fn conversations_end_with_a_bounded_question() {
        let question = message(ChatRole::User, "How volatile is it?");
        assert!(valid_messages(std::slice::from_ref(&question)));
        assert!(!valid_messages(&[]));
        assert!(!valid_messages(&[
            question.clone(),
            message(ChatRole::Assistant, "Quite.")
        ]));
        assert!(!valid_messages(&[message(ChatRole::User, "   ")]));
        let long = "é".repeat(MAX_MESSAGE_CHARS);
        assert!(valid_messages(&[message(ChatRole::User, &long)]));
        assert!(!valid_messages(&[message(
            ChatRole::User,
            &format!("{long}x")
        )]));
        assert!(!valid_messages(&vec![question; MAX_MESSAGES + 1]));
    }

    #[test]
    fn the_body_limit_holds_the_largest_valid_request() {
        let worst = message(ChatRole::User, &"\u{1f}".repeat(MAX_MESSAGE_CHARS));
        let longest_id = format!("{0}-{0}", "A".repeat(10));
        assert!(InstrumentId::parse(&longest_id).is_some());
        let body = serde_json::json!({
            "messages": vec![worst; MAX_MESSAGES],
            "context": { "instrument": longest_id, "interval": Interval::FifteenMinutes },
            "attachments": AssistantAttachment::ALL,
        });
        assert!(serde_json::to_vec(&body).unwrap().len() <= BODY_LIMIT_BYTES);
    }

    #[test]
    fn attachments_are_bounded_and_unique() {
        use AssistantAttachment::*;
        assert!(valid_attachments(&[]));
        assert!(valid_attachments(AssistantAttachment::ALL));
        assert!(!valid_attachments(&[Portfolio, LatestTrade, Portfolio]));
    }

    /// Utoipa needs literal limits, so the contract is checked against the constants here.
    #[test]
    fn the_contract_states_the_request_limits() {
        let document = serde_json::to_value(crate::openapi()).unwrap();
        let schemas = &document["components"]["schemas"];
        let request = &schemas["AssistantRequest"]["properties"];
        assert_eq!(request["messages"]["maxItems"], MAX_MESSAGES);
        let content = &schemas["ChatMessage"]["properties"]["content"];
        assert_eq!(content["maxLength"], MAX_MESSAGE_CHARS);
        assert_eq!(request["attachments"]["maxItems"], MAX_ATTACHMENTS);
        assert_eq!(request["attachments"]["uniqueItems"], true);
        assert_eq!(
            schemas["AssistantAttachment"]["enum"],
            serde_json::to_value(AssistantAttachment::ALL).unwrap(),
        );
    }

    #[test]
    fn only_https_citation_links_pass() {
        for url in ["https://example.com/news/1", "HTTPS://example.com"] {
            assert!(safe_url(url), "{url}");
        }
        for url in [
            "http://example.com",
            "javascript:alert(1)",
            "data:text/html,<p>x</p>",
            "https://",
            "https://exa mple.com",
            "https://example.com/\n",
            "//example.com",
        ] {
            assert!(!safe_url(url), "{url}");
        }
        assert!(!safe_url(&format!("https://{}", "a".repeat(MAX_URL_BYTES))));
        let citation = |url: &str| AssistantEvent::Citation {
            citation: Citation {
                id: 1,
                kind: EvidenceKind::News,
                title: "Title".into(),
                source: "Source".into(),
                observed_at_ms: Timestamp::from_unix_ms(0),
                url: Some(url.into()),
            },
        };
        let AssistantEvent::Citation { citation: kept } = sanitize(citation("https://a.example"))
        else {
            unreachable!()
        };
        assert_eq!(kept.url.as_deref(), Some("https://a.example"));
        let AssistantEvent::Citation { citation: dropped } = sanitize(citation("javascript:x"))
        else {
            unreachable!()
        };
        assert_eq!(dropped.url, None);
    }
}
