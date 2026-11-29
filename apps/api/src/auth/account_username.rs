//! Changing the signed-in account's username ([ADR 0012]). A username is public and grants
//! nothing, so a live session is enough; changes are limited per account.
//!
//! [ADR 0012]: ../../../../docs/decisions/0012-account-settings.md

use std::time::Duration;

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::HeaderMap,
};
use serde::Deserialize;
use utoipa::ToSchema;

use super::{
    Account, account_outage, authenticate,
    credentials::{LoginDigest, Username},
    ensure_available, session_digest,
};
use crate::{
    AppState,
    error::{ApiError, ErrorResponse},
    store::AttemptLimits,
};

/// Username changes are counted over this window.
pub const USERNAME_WINDOW: Duration = Duration::from_secs(60 * 60);
pub const MAX_USERNAME_CHANGES: u32 = 5;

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
    let mut account = authenticate(&state, &headers)
        .await
        .map_err(account_outage)?
        .account;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let username = Username::parse(&body.username).ok_or(ApiError::InvalidUsername)?;
    if account.username.as_ref() == Some(&username) {
        return Ok(Json(account.into()));
    }
    let services = state.services()?;
    // Changing only the case keeps the account's own key, which is not taken by anyone else.
    let own = account
        .username
        .as_ref()
        .is_some_and(|name| name.key() == username.key());
    if !own {
        ensure_available(services, &username)
            .await
            .map_err(account_outage)?;
    }
    let now = services.clock.now();
    if !services
        .store
        .reserve_password_attempt(
            &LoginDigest::username_change(&services.secret, account.id),
            None,
            now,
            &AttemptLimits {
                window_start: now - USERNAME_WINDOW,
                max_per_login: MAX_USERNAME_CHANGES,
                max_per_client: 0,
            },
        )
        .await
        .map_err(|error| account_outage(error.into()))?
    {
        tracing::warn!("username_change_rate_limited");
        return Err(ApiError::UsernameChangeLimited {
            retry_after: USERNAME_WINDOW,
        });
    }
    let token = session_digest(&headers).ok_or(ApiError::Unauthenticated)?;
    if !services
        .store
        .change_username(account.id, &token, &username, now)
        .await
        .map_err(|error| account_outage(error.into()))?
    {
        // Either the session ended meanwhile, or another account took the name first.
        authenticate(&state, &headers)
            .await
            .map_err(account_outage)?;
        return Err(ApiError::UsernameTaken);
    }
    tracing::info!("username_changed");
    account.username = Some(username);
    Ok(Json(account.into()))
}
