//! Passwordless email code sign in with server-side sessions.
//!
//! Codes and session tokens are stored only as digests. Codes are bound to one address,
//! expire after ten minutes, allow five attempts and are rate limited per address and client.
//! Limits are enforced by the store in the same atomic step that stores the code.

pub mod credentials;

use std::time::Duration;

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode, header},
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    AppState, Services,
    clock::{Timestamp, whole_seconds},
    error::{ApiError, ErrorResponse},
    mail::sign_in_code_email,
    store::{
        AccountRecord, CodeActivity, CodeId, CodeLimits, NewEmailCode, NewSession, RequestWindow,
        StoreResult,
    },
};
use credentials::{ClientDigest, CodeDigest, EmailAddress, EmailCode, SessionToken};

/// Internal header the web application sets to the visitor's IP address.
/// The API is reachable only through the web Worker's service binding.
pub const CLIENT_HEADER: &str = "x-dexera-client";

pub const CODE_TTL: Duration = Duration::from_secs(10 * 60);
pub const RESEND_COOLDOWN: Duration = Duration::from_secs(30);
pub const RATE_WINDOW: Duration = Duration::from_secs(60 * 60);
pub const MAX_CODES_PER_EMAIL: u32 = 5;
pub const MAX_CODES_PER_CLIENT: u32 = 20;
pub const MAX_CODE_ATTEMPTS: u32 = 5;
pub const SESSION_TTL: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// Codes outlive every rate-limit window by this long before the daily cleanup removes them.
pub const CODE_RETENTION: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct EmailCodeRequest {
    // Parsed by the handler so a malformed address gets its own error code.
    #[schema(value_type = EmailAddress)]
    email: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct EmailCodeAccepted {
    #[schema(minimum = 1)]
    expires_in_seconds: u32,
    #[schema(minimum = 1)]
    resend_after_seconds: u32,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SessionRequest {
    #[schema(value_type = EmailAddress)]
    email: String,
    #[schema(value_type = EmailCode)]
    code: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct Account {
    email: EmailAddress,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SessionCreated {
    token: SessionToken,
    expires_at_ms: Timestamp,
    account: Account,
    /// True when this sign in created the account.
    account_created: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SessionResponse {
    account: Account,
    expires_at_ms: Timestamp,
}

/// Sends a six digit sign-in code to the address. New addresses get an account on verification.
#[utoipa::path(
    post,
    path = "/v1/auth/email-codes",
    tag = "auth",
    request_body = EmailCodeRequest,
    params(("x-dexera-client" = Option<String>, Header, description = "Visitor IP address set by the web application")),
    responses(
        (status = 202, description = "A code was sent", body = EmailCodeAccepted),
        (status = 400, description = "Malformed request or email address", body = ErrorResponse),
        (status = 429, description = "Too many codes requested", body = ErrorResponse),
        (status = 503, description = "Email delivery or storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn request_code(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<EmailCodeRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<EmailCodeAccepted>), ApiError> {
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let email = EmailAddress::parse(&body.email).ok_or(ApiError::InvalidEmail)?;
    let services = state.services()?;
    let now = services.clock.now();
    let client = headers
        .get(CLIENT_HEADER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| ClientDigest::new(&services.secret, value));

    let id = CodeId::new();
    let code = EmailCode::generate()?;
    let issued = NewEmailCode {
        id,
        digest: CodeDigest::new(&services.secret, &id, &email, &code),
        email: email.clone(),
        client,
        created_at: now,
        expires_at: now + CODE_TTL,
    };
    if !services
        .store
        .insert_code_within(&issued, &code_limits(now))
        .await?
    {
        let activity = services
            .store
            .code_activity(&email, issued.client.as_ref(), now - RATE_WINDOW)
            .await?;
        return Err(refused(&activity, now));
    }

    let message = sign_in_code_email(&email, &code, CODE_TTL, id);
    if services.mailer.send(&message).await.is_err() {
        // The code stays stored: it counts toward the limits (a timed-out send may still have
        // been delivered) and keeps superseding older codes, but it can no longer be used.
        let _ = services.store.revoke_code(id, now).await;
        tracing::error!("email_code_delivery_failed");
        return Err(ApiError::EmailUnavailable);
    }
    tracing::info!("email_code_sent");
    Ok((
        StatusCode::ACCEPTED,
        Json(EmailCodeAccepted {
            expires_in_seconds: whole_seconds(CODE_TTL),
            resend_after_seconds: whole_seconds(RESEND_COOLDOWN),
        }),
    ))
}

/// Verifies the latest code for the address and starts a 30 day session.
#[utoipa::path(
    post,
    path = "/v1/auth/session",
    tag = "auth",
    request_body = SessionRequest,
    responses(
        (status = 201, description = "Signed in", body = SessionCreated),
        (status = 400, description = "Malformed request", body = ErrorResponse),
        (status = 401, description = "Wrong, expired or used code", body = ErrorResponse),
        (status = 429, description = "Attempt limit reached for this code", body = ErrorResponse),
        (status = 503, description = "Storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn create_session(
    State(state): State<AppState>,
    body: Result<Json<SessionRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<SessionCreated>), ApiError> {
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let email = EmailAddress::parse(&body.email).ok_or(ApiError::InvalidEmail)?;
    let code = EmailCode::parse(&body.code).ok_or(ApiError::InvalidCode)?;
    let services = state.services()?;
    let now = services.clock.now();

    let active = services
        .store
        .latest_active_code(&email, now)
        .await?
        .ok_or(ApiError::InvalidCode)?;
    if !services
        .store
        .reserve_attempt(active.id, MAX_CODE_ATTEMPTS)
        .await?
    {
        return Err(ApiError::TooManyAttempts);
    }
    if !active
        .digest
        .matches(&services.secret, &active.id, &email, &code)
    {
        tracing::info!("email_code_mismatch");
        return Err(ApiError::InvalidCode);
    }
    if !services.store.consume_code(active.id, now).await? {
        return Err(ApiError::InvalidCode);
    }

    let (account, account_created) = services.store.find_or_create_account(&email, now).await?;
    let token = SessionToken::generate()?;
    let expires_at = now + SESSION_TTL;
    services
        .store
        .insert_session(&NewSession {
            token: token.digest(),
            account: account.id,
            created_at: now,
            expires_at,
        })
        .await?;
    tracing::info!(account_created, "session_created");
    Ok((
        StatusCode::CREATED,
        Json(SessionCreated {
            token,
            expires_at_ms: expires_at,
            account: Account {
                email: account.email,
            },
            account_created,
        }),
    ))
}

/// Returns the account for a bearer session token.
#[utoipa::path(
    get,
    path = "/v1/auth/session",
    tag = "auth",
    security(("session" = [])),
    responses(
        (status = 200, description = "The session is valid", body = SessionResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn current_session(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<SessionResponse>, ApiError> {
    let token = bearer_token(&headers).ok_or(ApiError::Unauthenticated)?;
    let services = state.services()?;
    let session = services
        .store
        .session(&token.digest(), services.clock.now())
        .await?
        .ok_or(ApiError::Unauthenticated)?;
    Ok(Json(SessionResponse {
        account: Account {
            email: session.account.email,
        },
        expires_at_ms: session.expires_at,
    }))
}

/// Ends the session. Unknown tokens are treated as already signed out.
#[utoipa::path(
    delete,
    path = "/v1/auth/session",
    tag = "auth",
    security(("session" = [])),
    responses(
        (status = 204, description = "Signed out"),
        (status = 401, description = "No bearer token", body = ErrorResponse),
        (status = 503, description = "Storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn delete_session(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let token = bearer_token(&headers).ok_or(ApiError::Unauthenticated)?;
    let services = state.services()?;
    services.store.delete_session(&token.digest()).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The account behind the request's bearer session, for routes that require sign in.
pub(crate) async fn authenticate(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<AccountRecord, ApiError> {
    let token = bearer_token(headers).ok_or(ApiError::Unauthenticated)?;
    let services = state.services()?;
    services
        .store
        .session(&token.digest(), services.clock.now())
        .await?
        .map(|session| session.account)
        .ok_or(ApiError::Unauthenticated)
}

/// Removes codes past their retention and expired sessions. Run by the daily cron.
pub async fn delete_stale(services: &Services) -> StoreResult<()> {
    let now = services.clock.now();
    services.store.delete_stale(now - CODE_RETENTION, now).await
}

fn code_limits(now: Timestamp) -> CodeLimits {
    CodeLimits {
        cooldown_start: now - RESEND_COOLDOWN,
        window_start: now - RATE_WINDOW,
        max_per_email: MAX_CODES_PER_EMAIL,
        max_per_client: MAX_CODES_PER_CLIENT,
    }
}

/// When the window holds `max` requests, the time its oldest request leaves the window.
fn window_full(window: &RequestWindow, max: u32) -> Option<Timestamp> {
    (window.count >= max)
        .then_some(window.oldest)
        .flatten()
        .map(|oldest| oldest + RATE_WINDOW)
}

/// The error for a refused code request, retrying once every limit that applies has passed.
fn refused(activity: &CodeActivity, now: Timestamp) -> ApiError {
    let client_full = window_full(&activity.client, MAX_CODES_PER_CLIENT);
    if client_full.is_some() {
        tracing::warn!("email_code_client_rate_limited");
    }
    let cooldown = activity.email.latest.map(|latest| latest + RESEND_COOLDOWN);
    let until = [
        cooldown,
        window_full(&activity.email, MAX_CODES_PER_EMAIL),
        client_full,
    ]
    .into_iter()
    .flatten()
    .filter(|until| now < *until)
    .max()
    // A concurrent request took the last slot and the read raced it; the cooldown is the
    // shortest wait that could succeed.
    .unwrap_or(now + RESEND_COOLDOWN);
    ApiError::RateLimited {
        retry_after: now.until(until),
    }
}

fn bearer_token(headers: &HeaderMap) -> Option<SessionToken> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    SessionToken::parse(value.strip_prefix("Bearer ")?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bearer_tokens_must_be_well_formed() {
        let token = SessionToken::generate().unwrap();
        let mut headers = HeaderMap::new();
        assert_eq!(bearer_token(&headers), None);
        for (value, expected) in [
            (format!("Bearer {}", token.as_str()), Some(token.clone())),
            (format!("bearer {}", token.as_str()), None),
            ("Bearer short".to_owned(), None),
            (format!("Basic {}", token.as_str()), None),
        ] {
            headers.insert(header::AUTHORIZATION, value.parse().unwrap());
            assert_eq!(bearer_token(&headers), expected, "{value}");
        }
    }

    #[test]
    fn a_full_window_reopens_when_its_oldest_request_expires() {
        let oldest = Timestamp::from_unix_ms(1_000);
        let window = RequestWindow {
            count: 3,
            oldest: Some(oldest),
            latest: Some(oldest),
        };
        assert_eq!(window_full(&window, 4), None);
        assert_eq!(window_full(&window, 3), Some(oldest + RATE_WINDOW));
    }
}
