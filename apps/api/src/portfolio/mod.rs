//! Session-owned, read-only portfolio accounting of the account's linked wallets.

pub mod amount;
pub mod calculate;
mod models;
mod wallets;
pub use models::*;

use std::sync::Arc;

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
    wallets::{WalletServices, store::StoredLedger},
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

/// What the local assistant may read: the account's simulated wallets. Real holdings never reach it.
pub struct SimulatedWallets(pub Arc<WalletServices>);

impl SimulatedWallets {
    /// `None` when the account has linked none.
    pub async fn snapshot(
        &self,
        owner: AccountId,
        now: Timestamp,
    ) -> Result<Option<PortfolioSnapshot>, PortfolioError> {
        let Some(venue) = &self.0.venue else {
            return Ok(None);
        };
        let linked = self
            .0
            .store
            .ledgers(owner)
            .await
            .map_err(|_| PortfolioError)?;
        let simulated: Vec<&StoredLedger> = linked
            .iter()
            .filter(|stored| venue.simulated(&stored.wallet.address))
            .collect();
        if simulated.is_empty() {
            return Ok(None);
        }
        let query = PortfolioQuery::default();
        wallets::snapshot(&simulated, DataSource::Simulated, &query, now).map(Some)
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
    let services = state
        .wallets
        .as_ref()
        .ok_or(ApiError::PortfolioUnavailable)?;
    let linked = services
        .store
        .ledgers(owner)
        .await
        .map_err(|_| ApiError::PortfolioUnavailable)?;
    let chosen: Vec<&StoredLedger> = linked
        .iter()
        .filter(|stored| query.wallet.is_none_or(|id| stored.wallet.id == id))
        .collect();
    if chosen.is_empty() && query.wallet.is_some() {
        return Err(ApiError::UnknownWallet);
    }
    // One simulated wallet makes the sum simulated.
    let source = if services.venue.as_ref().is_some_and(|venue| {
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
