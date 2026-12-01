//! The session a stream runs under, after its request has returned.

use std::{future::Future, sync::Arc};

use axum::http::HeaderMap;

use super::{authenticate, credentials::TokenDigest, session_digest};
use crate::{
    AppState,
    clock::{Clock, Timer, Timestamp},
    error::ApiError,
    moderation::PlatformRole,
    sse::{Budget, Pacing, Rhythm},
    store::{AccountId, AuthStore, StoreResult},
};

/// Whose stream it is, until when, and what it may still spend. Everything a stream asks of D1
/// goes through `query` or is put aside with `reserve`, so the budget holds.
#[derive(Clone)]
pub(crate) struct StreamSession {
    pub owner: AccountId,
    pub role: PlatformRole,
    pub clock: Arc<dyn Clock>,
    pub budget: Arc<Budget>,
    token: TokenDigest,
    expires_at: Timestamp,
    store: Arc<dyn AuthStore>,
}

impl StreamSession {
    /// The request's session. Refuses one that is missing, unknown or expired.
    pub async fn open(state: &AppState, headers: &HeaderMap) -> Result<Self, ApiError> {
        let budget = Arc::new(Budget::default());
        let session = budget.query(authenticate(state, headers)).await?;
        let services = state.services()?;
        Ok(Self {
            owner: session.account.id,
            role: session.account.role,
            clock: services.clock.clone(),
            budget,
            token: session_digest(headers).ok_or(ApiError::Unauthenticated)?,
            expires_at: session.expires_at,
            store: services.store.clone(),
        })
    }

    pub fn now(&self) -> Timestamp {
        self.clock.now()
    }

    /// Runs one query on the stream's budget.
    pub async fn query<F: Future>(&self, query: F) -> F::Output {
        self.budget.query(query).await
    }

    /// Whether the session is still live: the person did not sign out and it was not revoked.
    pub async fn active(&self) -> StoreResult<bool> {
        self.query(self.store.session_active(&self.token, self.now()))
            .await
    }

    pub fn pacing(&self, timer: &Arc<dyn Timer>, rhythm: Rhythm) -> Pacing {
        Pacing {
            timer: timer.clone(),
            clock: self.clock.clone(),
            expires_at: self.expires_at,
            budget: self.budget.clone(),
            rhythm,
        }
    }
}
