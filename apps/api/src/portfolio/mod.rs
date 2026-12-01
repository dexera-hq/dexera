//! Session-owned, read-only portfolio accounting: of the account's linked wallets, or without any,
//! in local development only, of a demo.

pub mod amount;
pub mod calculate;
mod models;
mod wallets;
pub use models::*;

use std::sync::Arc;

use async_trait::async_trait;
use axum::{
    Json,
    extract::{Query, State, rejection::QueryRejection},
    http::HeaderMap,
};

use crate::{
    AppState, auth,
    clock::Timestamp,
    error::{ApiError, ErrorResponse},
    market::DataSource,
    store::AccountId,
    wallets::store::StoredLedger,
};

pub const MAX_OBSERVATIONS: usize = 366;
pub const MAX_TRADES: usize = 256;
/// Closed trades listed, newest first, and as many more that match a search. Statistics count all.
pub const MAX_LISTED: usize = 500;
pub const MAX_ASSETS: usize = 32;
pub const MAX_SEARCH_CHARS: usize = 100;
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

/// The local demo. Era's attachments read it too, and only it: nothing here reaches a wallet.
pub struct PortfolioServices {
    pub data: Arc<dyn PortfolioData>,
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

#[utoipa::path(
    get, path = "/v1/portfolio", tag = "portfolio", security(("session" = [])), params(PortfolioQuery),
    responses(
        (status = 200, description = "The account's calculated portfolio", body = PortfolioSnapshot),
        (status = 400, description = "Invalid query", body = ErrorResponse),
        (status = 401, description = "Missing or expired session", body = ErrorResponse),
        (status = 404, description = "Not a wallet of the account", body = ErrorResponse),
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
    let linked: Vec<StoredLedger> = match &state.wallets {
        Some(services) => services
            .store
            .ledgers(owner)
            .await
            .map_err(|_| ApiError::PortfolioUnavailable)?,
        None => Vec::new(),
    };
    if linked.is_empty() {
        if query.wallet.is_some() {
            return Err(ApiError::UnknownWallet);
        }
        // Only local development has a demo, and nobody with a wallet sees it.
        if let Some(demo) = &state.portfolio {
            return Ok(Json(demo.snapshot(owner, &query, now).await?));
        }
        if state.wallets.is_none() {
            return Err(ApiError::PortfolioUnavailable);
        }
    }
    let venue = state.wallets.as_ref().and_then(|own| own.venue.as_ref());
    let chosen: Vec<&StoredLedger> = linked
        .iter()
        .filter(|stored| query.wallet.is_none_or(|id| stored.wallet.id == id))
        .collect();
    if chosen.is_empty() && query.wallet.is_some() {
        return Err(ApiError::UnknownWallet);
    }
    // One simulated wallet makes the sum simulated.
    let source = if venue.is_some_and(|venue| {
        chosen
            .iter()
            .any(|stored| venue.simulated(&stored.wallet.address))
    }) {
        DataSource::Simulated
    } else {
        DataSource::Hyperliquid
    };
    Ok(Json(wallets::snapshot(&chosen, source, &query, now)?))
}

#[cfg(test)]
mod tests;
