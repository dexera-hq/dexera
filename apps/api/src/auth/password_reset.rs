//! Resetting a forgotten password while signed out ([ADR 0024]). A code emailed to the address
//! proves it, as it does at sign in, so a reset grants nothing a code sign in does not: it sets
//! the password, ends every session of the account and starts one for the request.
//!
//! [ADR 0024]: ../../../../docs/decisions/0024-passwords-back-on.md

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::StatusCode,
};
use serde::Deserialize;
use utoipa::ToSchema;

use super::{
    SESSION_TTL, SessionCreated, check_code,
    credentials::{EmailAddress, EmailCode, SessionToken},
    password::{AccountPassword, PasswordHash},
};
use crate::{
    AppState,
    error::{ApiError, ErrorResponse},
    store::{ChangeAuthority, Login, NewSession, PasswordChange},
};

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PasswordResetRequest {
    #[schema(value_type = EmailAddress)]
    email: String,
    /// The latest code sent to the address.
    #[schema(value_type = EmailCode)]
    code: String,
    #[schema(value_type = AccountPassword)]
    new_password: String,
}

/// Sets a new password with the latest code sent to the address, ends every session of the
/// account and signs in.
#[utoipa::path(
    post,
    path = "/v1/auth/password-reset",
    tag = "auth",
    request_body = PasswordResetRequest,
    responses(
        (status = 201, description = "The password is reset and signed in; every earlier session ended", body = SessionCreated),
        (status = 400, description = "Malformed request, email address or password", body = ErrorResponse),
        (status = 401, description = "Wrong, expired or used code", body = ErrorResponse),
        (status = 403, description = "Passwords are off", body = ErrorResponse),
        (status = 404, description = "The code was right, but no account uses the address", body = ErrorResponse),
        (status = 409, description = "The password or code was changed or used meanwhile", body = ErrorResponse),
        (status = 429, description = "Attempt limit reached for this code", body = ErrorResponse),
        (status = 503, description = "Storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn reset_password(
    State(state): State<AppState>,
    body: Result<Json<PasswordResetRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<SessionCreated>), ApiError> {
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let services = state.services()?;
    if !services.passwords {
        return Err(ApiError::PasswordsOff);
    }
    let email = EmailAddress::parse(&body.email).ok_or(ApiError::InvalidEmail)?;
    let code = EmailCode::parse(&body.code).ok_or(ApiError::InvalidCode)?;
    // The same rules as sign up, checked before the code is, so a refusal spends no attempt.
    let password = AccountPassword::parse(&body.new_password).ok_or(ApiError::InvalidPassword)?;
    let now = services.clock.now();
    let id = check_code(services, &email, &code, now).await?;
    // The code proved the address, so saying it has no account reveals nothing new.
    let (account, expected) = services
        .store
        .password_account(&Login::Email(email))
        .await?
        .ok_or(ApiError::NoAccount)?;
    // Hashed only once a code matched, so each hash costs a code the address received.
    let hash = PasswordHash::new(&password)?;
    let token = SessionToken::generate()?;
    let expires_at = now + SESSION_TTL;
    let change = PasswordChange {
        authority: ChangeAuthority::Code(id),
        expected,
        hash,
        replacement: NewSession {
            token: token.digest(),
            account: account.id,
            created_at: now,
            expires_at,
        },
    };
    if !services.store.change_password(&change).await? {
        // Another request spent the code or changed the password first.
        return Err(ApiError::PasswordChanged);
    }
    tracing::info!(first = change.expected.is_none(), "password_reset");
    Ok((
        StatusCode::CREATED,
        Json(SessionCreated {
            token,
            expires_at_ms: expires_at,
            account: account.into(),
            account_created: false,
        }),
    ))
}
