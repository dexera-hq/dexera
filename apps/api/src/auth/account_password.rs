//! Setting or changing the signed-in account's password ([ADR 0012]). It takes a live session
//! and a proof: the current password, or a code emailed to the account's own address, which is
//! also how an account without a password sets one. A change ends every session of the account
//! and starts a new one for the request.
//!
//! Nothing else depends on this module, so it can be removed if password sign in is dropped.
//!
//! [ADR 0012]: ../../../../docs/decisions/0012-account-settings.md

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use super::{
    EmailCodeAccepted, MAX_PASSWORD_ATTEMPTS_PER_CLIENT, MAX_PASSWORD_ATTEMPTS_PER_LOGIN,
    PASSWORD_WINDOW, SESSION_TTL, SessionCreated, account_outage, authenticate, check_code,
    client_digest,
    credentials::{EmailCode, LoginDigest, SessionToken},
    password::{AccountPassword, PasswordHash},
    send_code, session_digest,
};
use crate::{
    AppState, Services,
    clock::Timestamp,
    error::{ApiError, ErrorResponse},
    store::{AccountRecord, AttemptLimits, CodeId, Login, NewSession, PasswordChange, StoreError},
};

#[derive(Serialize, ToSchema)]
pub struct PasswordStatus {
    /// Whether the account has a password. Without one, only an emailed code can set it.
    set: bool,
}

/// What shows that the person, and not only someone at their open session, asks.
#[derive(Deserialize, ToSchema)]
#[serde(tag = "method", rename_all = "snake_case", deny_unknown_fields)]
pub enum PasswordProof {
    CurrentPassword {
        // Malformed passwords match nothing rather than being a malformed request.
        #[schema(min_length = 1, max_length = 128)]
        password: String,
    },
    EmailCode {
        #[schema(value_type = EmailCode)]
        code: String,
    },
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PasswordChangeRequest {
    proof: PasswordProof,
    #[schema(value_type = AccountPassword)]
    new_password: String,
}

fn outage(error: StoreError) -> ApiError {
    account_outage(error.into())
}

/// Says whether the account has a password.
#[utoipa::path(
    get,
    path = "/v1/account/password",
    tag = "account",
    security(("session" = [])),
    responses(
        (status = 200, description = "Whether a password is set", body = PasswordStatus),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn password_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<PasswordStatus>, ApiError> {
    let account = authenticate(&state, &headers)
        .await
        .map_err(account_outage)?
        .account;
    let set = current_hash(state.services()?, &account).await?.is_some();
    Ok(Json(PasswordStatus { set }))
}

/// Emails the account a code that can prove a password change. It is the same code as sign in
/// sends, under the same limits; the address is the session's, never the request's.
#[utoipa::path(
    post,
    path = "/v1/account/password/email-code",
    tag = "account",
    security(("session" = [])),
    params(("x-dexera-client" = Option<String>, Header, description = "Visitor IP address set by the web application")),
    responses(
        (status = 202, description = "A code was sent", body = EmailCodeAccepted),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 429, description = "Too many codes requested", body = ErrorResponse),
        (status = 503, description = "Email delivery or storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn request_password_code(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<(StatusCode, Json<EmailCodeAccepted>), ApiError> {
    let account = authenticate(&state, &headers)
        .await
        .map_err(account_outage)?
        .account;
    send_code(state.services()?, &headers, account.email)
        .await
        .map_err(account_outage)
}

/// Sets or changes the password and replaces every session of the account with a new one.
#[utoipa::path(
    put,
    path = "/v1/account/password",
    tag = "account",
    security(("session" = [])),
    request_body = PasswordChangeRequest,
    params(("x-dexera-client" = Option<String>, Header, description = "Visitor IP address set by the web application")),
    responses(
        (status = 200, description = "The password changed; every earlier session ended", body = SessionCreated),
        (status = 400, description = "Malformed request, or an invalid or unchanged password", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "The current password or the code is wrong", body = ErrorResponse),
        (status = 409, description = "The password or code was changed or used meanwhile", body = ErrorResponse),
        (status = 429, description = "Too many attempts", body = ErrorResponse),
        (status = 503, description = "Storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn change_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<PasswordChangeRequest>, JsonRejection>,
) -> Result<Json<SessionCreated>, ApiError> {
    let account = authenticate(&state, &headers)
        .await
        .map_err(account_outage)?
        .account;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let password = AccountPassword::parse(&body.new_password).ok_or(ApiError::InvalidPassword)?;
    let services = state.services()?;
    let now = services.clock.now();
    // Counted before anything is checked or hashed, so every guess spends an attempt.
    if !services
        .store
        .reserve_password_attempt(
            &LoginDigest::password_change(&services.secret, account.id),
            client_digest(services, &headers).as_ref(),
            now,
            &AttemptLimits {
                window_start: now - PASSWORD_WINDOW,
                max_per_login: MAX_PASSWORD_ATTEMPTS_PER_LOGIN,
                max_per_client: MAX_PASSWORD_ATTEMPTS_PER_CLIENT,
            },
        )
        .await
        .map_err(outage)?
    {
        tracing::warn!("password_change_rate_limited");
        return Err(ApiError::PasswordChangeLimited {
            retry_after: PASSWORD_WINDOW,
        });
    }
    let expected = current_hash(services, &account).await?;
    let code = prove(
        services,
        &account,
        expected.as_ref(),
        &body.proof,
        &password,
        now,
    )
    .await?;
    let hash = PasswordHash::new(&password).map_err(|error| account_outage(error.into()))?;
    let token = SessionToken::generate().map_err(|error| account_outage(error.into()))?;
    let expires_at = now + SESSION_TTL;
    let change = PasswordChange {
        session: session_digest(&headers).ok_or(ApiError::Unauthenticated)?,
        expected,
        hash,
        code,
        replacement: NewSession {
            token: token.digest(),
            account: account.id,
            created_at: now,
            expires_at,
        },
    };
    if !services
        .store
        .change_password(&change)
        .await
        .map_err(outage)?
    {
        // Another request ended the session, changed the password or spent the code first.
        authenticate(&state, &headers)
            .await
            .map_err(account_outage)?;
        return Err(ApiError::PasswordChanged);
    }
    tracing::info!("password_changed");
    Ok(Json(SessionCreated {
        token,
        expires_at_ms: expires_at,
        account: account.into(),
        account_created: false,
    }))
}

/// Checks the proof, and returns the code to spend when it is one.
async fn prove(
    services: &Services,
    account: &AccountRecord,
    expected: Option<&PasswordHash>,
    proof: &PasswordProof,
    new: &AccountPassword,
    now: Timestamp,
) -> Result<Option<CodeId>, ApiError> {
    match proof {
        PasswordProof::CurrentPassword { password } => {
            let current = AccountPassword::parse(password)
                .filter(|current| expected.is_some_and(|hash| hash.matches(current)));
            let Some(current) = current else {
                tracing::info!("password_change_refused");
                return Err(ApiError::WrongCurrentPassword);
            };
            // Only told to someone who knows the password, so it reveals nothing.
            if &current == new {
                return Err(ApiError::PasswordUnchanged);
            }
            Ok(None)
        }
        PasswordProof::EmailCode { code } => {
            let code = EmailCode::parse(code).ok_or(ApiError::PasswordCodeRefused)?;
            check_code(services, &account.email, &code, now)
                .await
                .map(Some)
                .map_err(|error| match error {
                    ApiError::InvalidCode => ApiError::PasswordCodeRefused,
                    error => account_outage(error),
                })
        }
    }
}

async fn current_hash(
    services: &Services,
    account: &AccountRecord,
) -> Result<Option<PasswordHash>, ApiError> {
    Ok(services
        .store
        .password_account(&Login::Email(account.email.clone()))
        .await
        .map_err(outage)?
        .and_then(|(_, hash)| hash))
}
