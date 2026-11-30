//! Changing the signed-in account's username ([ADR 0014]). A username is public and grants
//! nothing, so a live session is enough; changes are limited per account.
//!
//! [ADR 0014]: ../../../../docs/decisions/0014-account-settings.md

use std::time::Duration;

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::HeaderMap,
};
use serde::Deserialize;
use utoipa::ToSchema;

use super::{
    Account, attempt_wait, authenticate,
    credentials::{AttemptKey, Username},
    ensure_available, session_digest,
};
use crate::{
    AppState,
    error::{ApiError, ErrorResponse},
    limits::Limit,
    store::Attempt,
};

/// Username changes are counted over this window.
pub const USERNAME_WINDOW: Duration = Limit::ChangeUsername.exact().per;
pub const MAX_USERNAME_CHANGES: u32 = Limit::ChangeUsername.exact().max;

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UsernameChange {
    #[schema(value_type = Username)]
    username: String,
}

/// Changes the account's username, under the same rules as sign up. Saving the name it already
/// has changes nothing and does not count toward the limit.
#[utoipa::path(
    put,
    path = "/v1/account/username",
    tag = "account",
    security(("session" = [])),
    request_body = UsernameChange,
    responses(
        (status = 200, description = "The account with its username", body = Account),
        (status = 400, description = "Malformed request or username", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 409, description = "The username is taken", body = ErrorResponse),
        (status = 429, description = "Too many changes", body = ErrorResponse),
        (status = 503, description = "Storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn change_username(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<UsernameChange>, JsonRejection>,
) -> Result<Json<Account>, ApiError> {
    rename(&state, &headers, body)
        .await
        .map(Json)
        .map_err(|error| match error {
            // An outage in account settings' own words.
            ApiError::AuthUnavailable => ApiError::AccountUnavailable,
            error => error,
        })
}

async fn rename(
    state: &AppState,
    headers: &HeaderMap,
    body: Result<Json<UsernameChange>, JsonRejection>,
) -> Result<Account, ApiError> {
    let mut account = authenticate(state, headers).await?.account;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let username = Username::parse(&body.username).ok_or(ApiError::InvalidUsername)?;
    if account.username.as_ref() == Some(&username) {
        return Ok(account.into());
    }
    let services = state.services()?;
    // Changing only the case keeps the account's own key, which is not taken by anyone else.
    let own = account
        .username
        .as_ref()
        .is_some_and(|name| name.key() == username.key());
    if !own {
        ensure_available(services, &username).await?;
    }
    let now = services.clock.now();
    let attempt = Attempt {
        key: &AttemptKey::username_change(&services.secret, account.id),
        max_per_key: MAX_USERNAME_CHANGES,
        client: None,
        window: USERNAME_WINDOW,
        now,
    };
    if !services.store.admit_attempt(&attempt).await? {
        tracing::warn!("username_change_rate_limited");
        return Err(ApiError::RateLimited {
            limit: Limit::ChangeUsername,
            retry_after: attempt_wait(services, &attempt).await?,
        });
    }
    let token = session_digest(headers).ok_or(ApiError::Unauthenticated)?;
    if !services
        .store
        .change_username(account.id, &token, &username, now)
        .await?
    {
        // Either the session ended meanwhile, or another account took the name first.
        authenticate(state, headers).await?;
        return Err(ApiError::UsernameTaken);
    }
    tracing::info!("username_changed");
    account.username = Some(username);
    Ok(account.into())
}
