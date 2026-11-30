//! Session-owned, read-only portfolio accounting. Providers supply normalized records;
//! calculations, contracts and routes are independent of the local simulation.

pub mod amount;
pub mod calculate;
mod models;
pub use models::*;

use std::sync::Arc;

use async_trait::async_trait;
use axum::{
    Json,
    extract::{Query, State, rejection::QueryRejection},
    http::HeaderMap,
    response::Response,
};
use serde::Serialize;
use utoipa::ToSchema;

use crate::{
    AppState,
    auth::{self, stream::StreamSession},
    clock::{Timer, Timestamp},
    error::{ApiError, ErrorBody, ErrorResponse},
    sse,
    store::AccountId,
};

pub const MAX_OBSERVATIONS: usize = 366;
pub const MAX_TRADES: usize = 256;
pub const MAX_ASSETS: usize = 32;
pub const MAX_SEARCH_CHARS: usize = 100;
pub const UPDATE_MS: i64 = 5_000;
/// Snapshots come from the provider; only the session check queries.
const RHYTHM: sse::Rhythm = sse::Rhythm {
    polls: sse::MAX_POLLS,
    active: sse::POLL,
    quiet: sse::POLL,
    queries: 1,
};

/// Invalid normalized records or a failed provider. Never contains vendor/private payloads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PortfolioError;

impl From<PortfolioError> for ApiError {
    fn from(_: PortfolioError) -> Self {
        tracing::error!("portfolio_data_failed");
        Self::PortfolioUnavailable
    }
}

#[async_trait]
pub trait PortfolioData: Send + Sync {
    /// A bounded history, opening cash checkpoint and all positions carried into it.
    /// `owner` always comes from authentication, never from a browser-supplied account id.
    async fn records(
        &self,
        owner: AccountId,
        at: Timestamp,
    ) -> Result<PortfolioRecords, PortfolioError>;
}

pub struct PortfolioServices {
    pub data: Arc<dyn PortfolioData>,
    pub timer: Arc<dyn Timer>,
}

impl PortfolioServices {
    pub async fn snapshot(
        &self,
        owner: AccountId,
        query: &PortfolioQuery,
        now: Timestamp,
    ) -> Result<PortfolioSnapshot, PortfolioError> {
        calculate::calculate(&self.data.records(owner, now).await?, query, now)
    }
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PortfolioEvent {
    Snapshot { snapshot: Box<PortfolioSnapshot> },
    Heartbeat {},
    Error { error: ErrorBody },
}

#[utoipa::path(
    get, path = "/v1/portfolio", tag = "portfolio", security(("session" = [])), params(PortfolioQuery),
    responses(
        (status = 200, description = "The account's calculated portfolio", body = PortfolioSnapshot),
        (status = 400, description = "Invalid query", body = ErrorResponse),
        (status = 401, description = "Missing or expired session", body = ErrorResponse),
        (status = 503, description = "Portfolio is unavailable", body = ErrorResponse)
    )
)]
pub async fn portfolio_snapshot(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<PortfolioQuery>, QueryRejection>,
) -> Result<Json<PortfolioSnapshot>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    if !calculate::validate_query(&query) {
        return Err(ApiError::InvalidRequest);
    }
    let now = state.services()?.clock.now();
    Ok(Json(state.portfolio()?.snapshot(owner, &query, now).await?))
}

#[utoipa::path(
    get, path = "/v1/portfolio/stream", tag = "portfolio", security(("session" = [])), params(PortfolioQuery),
    responses(
        (status = 200, description = "Session-bound snapshots every five seconds", body = PortfolioEvent, content_type = "text/event-stream"),
        (status = 400, description = "Invalid query", body = ErrorResponse),
        (status = 401, description = "Missing or expired session", body = ErrorResponse),
        (status = 503, description = "Portfolio is unavailable", body = ErrorResponse)
    )
)]
pub async fn portfolio_stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<PortfolioQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let session = StreamSession::open(&state, &headers).await?;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    if !calculate::validate_query(&query) {
        return Err(ApiError::InvalidRequest);
    }
    let portfolio = state.portfolio()?.clone();
    let initial = portfolio
        .snapshot(session.owner, &query, session.now())
        .await?;
    let pacing = session.pacing(&portfolio.timer, RHYTHM);
    let checks = session.clone();
    let allowed = move || {
        let session = checks.clone();
        async move {
            session
                .active()
                .await
                .map_err(|_| ApiError::PortfolioUnavailable.body())
        }
    };
    let read = move |previous: Option<i64>| {
        let (portfolio, session, query) = (portfolio.clone(), session.clone(), query.clone());
        let initial = previous.is_none().then(|| initial.clone());
        async move {
            let now = session.now();
            let slot = now.unix_ms().div_euclid(UPDATE_MS);
            if previous == Some(slot) {
                return (previous, Ok(Some(Vec::new())));
            }
            let events = match initial {
                Some(snapshot) => Ok(snapshot),
                None => portfolio.snapshot(session.owner, &query, now).await,
            }
            .map(|snapshot| {
                Some(vec![PortfolioEvent::Snapshot {
                    snapshot: Box::new(snapshot),
                }])
            })
            .map_err(|error| ApiError::from(error).body());
            (Some(slot), events)
        }
    };
    let signals = sse::Signals {
        heartbeat: || PortfolioEvent::Heartbeat {},
        error: |error| PortfolioEvent::Error { error },
    };
    Ok(sse::response(
        sse::polling(pacing, None, signals, allowed, read),
        sse::POLL_RETRY,
    ))
}

#[cfg(test)]
mod tests;
