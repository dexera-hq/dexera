//! Every rate limit of the API, in one table ([`table`]), and the layer that applies them
//! ([ADR 0016]).
//!
//! Each route in `lib.rs` names its class when it is declared; one without a class does not
//! compile. The layer spends from the class's allowance before the handler runs, for the account
//! when its session is known here and for the visitor's network otherwise. Actions that can do
//! harm have a limit of their own on top, spent by their handler.
//!
//! Two mechanisms. *Memory* limits are token buckets in the isolate: they cost no storage and stop
//! floods, but every isolate counts on its own. *Exact* limits are counted by the D1 statement
//! that does the work, so parallel requests cannot pass one together; they guard what must be
//! exact. A memory limit never stops anyone it cannot name: without an account or an address the
//! request goes on to the exact limits.
//!
//! [ADR 0016]: ../../../../docs/decisions/0016-rate-limits.md

mod memory;
mod streams;
mod table;
mod window;

use std::time::Duration;

use axum::{
    extract::{MatchedPath, Request, State},
    http::StatusCode,
    middleware::Next,
    response::{IntoResponse, Response},
};

pub use memory::{Limiter, MAX_BLOCK, Memory, Subject};
pub use streams::{MAX_STREAMS, STREAM_WAIT, STREAMS_MESSAGE};
pub(crate) use table::client_table;
pub use table::{Action, Class, Exact, Limit, Quota, Rule};
pub use window::{Admission, Full, Window};

use crate::{AppState, auth, sse};

const fn seconds(count: u64) -> Duration {
    Duration::from_secs(count)
}

/// How a route is limited. Every route has one: `api!` does not compile without it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Policy {
    Limited(Class),
    /// Not limited, and why.
    Exempt(&'static str),
}

pub(crate) const READ: Policy = Policy::Limited(Class::Read);
pub(crate) const ASSET: Policy = Policy::Limited(Class::Asset);
pub(crate) const STREAM: Policy = Policy::Limited(Class::Stream);
pub(crate) const WRITE: Policy = Policy::Limited(Class::Write);
pub(crate) const POST: Policy = Policy::Limited(Class::Post);
pub(crate) const EXPENSIVE: Policy = Policy::Limited(Class::Expensive);
pub(crate) const AUTH: Policy = Policy::Limited(Class::Auth);
pub(crate) const ANONYMOUS: Policy = Policy::Limited(Class::Anonymous);

impl Policy {
    /// As the contract names it.
    pub fn name(self) -> &'static str {
        match self {
            Self::Limited(class) => class.rule().name,
            Self::Exempt(_) => "exempt",
        }
    }
}

/// Spends from the route's class before its handler runs.
pub(crate) async fn enforce(
    State((state, policy)): State<(AppState, Policy)>,
    request: Request,
    next: Next,
) -> Response {
    let Policy::Limited(class) = policy else {
        return next.run(request).await;
    };
    // Without services no route that could do work is configured; each answers 503 itself.
    let Ok(services) = state.services() else {
        return next.run(request).await;
    };
    let now = services.clock.now();
    let client = auth::client_digest(services, request.headers()).map(Subject::Client);
    let token = auth::session_digest(request.headers());
    let account = token
        .as_ref()
        .and_then(|token| state.limiter.account(token));
    // An account is counted as itself. A session not seen here yet counts for its network, so
    // made up tokens cannot reach storage at speed.
    let counted = if class.per_network() {
        client.map(|client| (Memory::from(class), client))
    } else {
        match (account, client, &token) {
            (Some(account), _, _) => Some((class.into(), Subject::Account(account))),
            (None, Some(client), _) => Some((Action::Unverified.into(), client)),
            (None, None, Some(token)) => Some((class.into(), Subject::Token(token.clone()))),
            (None, None, None) => None,
        }
    };
    if let Some((limit, subject)) = counted
        && let Err(retry_after) = state.limiter.spend(limit, &subject, 1, now)
    {
        return Limit::from(limit).refusal(retry_after).into_response();
    }
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map(|path| path.as_str().to_owned());
    let response = next.run(request).await;
    if class != Class::Stream || response.status() != StatusCode::OK {
        return response;
    }
    // The handler authenticated the session, so its account is known now.
    let account = token.and_then(|token| state.limiter.account(&token));
    let (Some(account), Some(route)) = (account, route) else {
        return response;
    };
    let is_stream = response
        .headers()
        .get(axum::http::header::CONTENT_TYPE)
        .is_some_and(|value| value == sse::CONTENT_TYPE);
    if !is_stream {
        return response;
    }
    state
        .limiter
        .streams
        .open(account, &route, services.clock.clone(), response)
}
