//! Passwordless email code sign in with server-side sessions.
//!
//! Codes and session tokens are stored only as digests. Codes are bound to one address,
//! expire after ten minutes, allow five attempts and are rate limited per address and client.

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode, header},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{KeyInit, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    AppState, Services,
    config::AuthSecret,
    error::{ApiError, ErrorResponse},
    mail::sign_in_code_email,
    store::{NewEmailCode, NewSession},
};

type HmacSha256 = hmac::Hmac<Sha256>;

/// Internal header the web application sets to the visitor's IP address.
/// The API is reachable only through the web Worker's service binding.
pub const CLIENT_HEADER: &str = "x-dexera-client";

pub const CODE_TTL_MS: i64 = 10 * 60 * 1000;
pub const RESEND_COOLDOWN_MS: i64 = 30 * 1000;
pub const RATE_WINDOW_MS: i64 = 60 * 60 * 1000;
pub const MAX_CODES_PER_EMAIL: u32 = 5;
pub const MAX_CODES_PER_CLIENT: u32 = 20;
pub const MAX_CODE_ATTEMPTS: u32 = 5;
pub const SESSION_TTL_MS: i64 = 30 * 24 * 60 * 60 * 1000;

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct EmailCodeRequest {
    #[schema(max_length = 254, example = "name@example.com")]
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
    #[schema(max_length = 254)]
    email: String,
    #[schema(pattern = "^[0-9]{6}$")]
    code: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct Account {
    email: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SessionCreated {
    /// Bearer token. Store it only in an HttpOnly cookie.
    token: String,
    expires_at_ms: i64,
    account: Account,
    /// True when this sign in created the account.
    account_created: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SessionResponse {
    account: Account,
    expires_at_ms: i64,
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
    let email = normalize_email(&body.email).ok_or(ApiError::InvalidEmail)?;
    let services = state.services()?;
    let now = services.clock.now_ms();
    let client = client_digest(&services.secret, &headers);

    let activity = services
        .store
        .code_activity(&email, client.as_deref(), now - RATE_WINDOW_MS)
        .await
        .map_err(|_| ApiError::ServiceUnavailable)?;
    if let Some(latest) = activity.latest_email_created_at_ms
        && now - latest < RESEND_COOLDOWN_MS
    {
        return Err(rate_limited(latest + RESEND_COOLDOWN_MS - now));
    }
    if activity.email_count >= MAX_CODES_PER_EMAIL {
        let oldest = activity.oldest_email_created_at_ms.unwrap_or(now);
        return Err(rate_limited(oldest + RATE_WINDOW_MS - now));
    }
    if activity.client_count >= MAX_CODES_PER_CLIENT {
        let oldest = activity.oldest_client_created_at_ms.unwrap_or(now);
        tracing::warn!("email_code_client_rate_limited");
        return Err(rate_limited(oldest + RATE_WINDOW_MS - now));
    }

    let id = Uuid::new_v4().to_string();
    let code = generate_code().map_err(|_| ApiError::ServiceUnavailable)?;
    services
        .store
        .insert_code(&NewEmailCode {
            id: id.clone(),
            email: email.clone(),
            code_digest: code_digest(&services.secret, &id, &email, &code),
            client_digest: client,
            created_at_ms: now,
            expires_at_ms: now + CODE_TTL_MS,
        })
        .await
        .map_err(|_| ApiError::ServiceUnavailable)?;

    let message = sign_in_code_email(&email, &code, CODE_TTL_MS / 60_000, &id);
    if services.mailer.send(&message).await.is_err() {
        // A code the person never received must not count against their limit.
        let _ = services.store.delete_code(&id).await;
        tracing::error!("email_code_delivery_failed");
        return Err(ApiError::EmailUnavailable);
    }
    tracing::info!("email_code_sent");
    Ok((
        StatusCode::ACCEPTED,
        Json(EmailCodeAccepted {
            expires_in_seconds: seconds(CODE_TTL_MS),
            resend_after_seconds: seconds(RESEND_COOLDOWN_MS),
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
    let email = normalize_email(&body.email).ok_or(ApiError::InvalidEmail)?;
    if !is_code(&body.code) {
        return Err(ApiError::InvalidCode);
    }
    let services = state.services()?;
    let now = services.clock.now_ms();
    let unavailable = |_| ApiError::ServiceUnavailable;

    let stored = services
        .store
        .latest_active_code(&email, now)
        .await
        .map_err(unavailable)?
        .ok_or(ApiError::InvalidCode)?;
    if !services
        .store
        .reserve_attempt(&stored.id, MAX_CODE_ATTEMPTS)
        .await
        .map_err(unavailable)?
    {
        return Err(ApiError::TooManyAttempts);
    }
    if !code_matches(
        &services.secret,
        &stored.id,
        &email,
        &body.code,
        &stored.code_digest,
    ) {
        tracing::info!("email_code_mismatch");
        return Err(ApiError::InvalidCode);
    }
    if !services
        .store
        .consume_code(&stored.id, now)
        .await
        .map_err(unavailable)?
    {
        return Err(ApiError::InvalidCode);
    }

    let (account, account_created) = services
        .store
        .find_or_create_account(&email, &Uuid::new_v4().to_string(), now)
        .await
        .map_err(unavailable)?;
    let token = new_session_token().map_err(|_| ApiError::ServiceUnavailable)?;
    let expires_at_ms = now + SESSION_TTL_MS;
    services
        .store
        .insert_session(&NewSession {
            token_digest: token_digest(&token),
            account_id: account.id,
            created_at_ms: now,
            expires_at_ms,
        })
        .await
        .map_err(unavailable)?;
    tracing::info!(account_created, "session_created");
    Ok((
        StatusCode::CREATED,
        Json(SessionCreated {
            token,
            expires_at_ms,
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
        .session(&token_digest(token), services.clock.now_ms())
        .await
        .map_err(|_| ApiError::ServiceUnavailable)?
        .ok_or(ApiError::Unauthenticated)?;
    Ok(Json(SessionResponse {
        account: Account {
            email: session.account.email,
        },
        expires_at_ms: session.expires_at_ms,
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
    services
        .store
        .delete_session(&token_digest(token))
        .await
        .map_err(|_| ApiError::ServiceUnavailable)?;
    Ok(StatusCode::NO_CONTENT)
}

/// Removes stale codes and expired sessions.
pub async fn delete_stale(services: &Services) -> Result<(), crate::store::StoreError> {
    let now = services.clock.now_ms();
    services
        .store
        .delete_stale(now - 24 * 60 * 60 * 1000, now)
        .await
}

fn rate_limited(remaining_ms: i64) -> ApiError {
    ApiError::RateLimited {
        retry_after_seconds: seconds(remaining_ms),
    }
}

fn seconds(ms: i64) -> u32 {
    u32::try_from((ms.max(0) + 999) / 1000).unwrap_or(u32::MAX)
}

/// Lowercases and validates an address. Accepts the common dot-atom form only.
pub fn normalize_email(value: &str) -> Option<String> {
    let email = value.trim().to_ascii_lowercase();
    if email.len() > 254 || !email.is_ascii() {
        return None;
    }
    let (local, domain) = email.split_once('@')?;
    let local_ok = !local.is_empty()
        && local.len() <= 64
        && !local.starts_with('.')
        && !local.ends_with('.')
        && !local.contains("..")
        && local
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "!#$%&'*+/=?^_`{|}~.-".contains(c));
    let labels: Vec<&str> = domain.split('.').collect();
    let domain_ok = labels.len() >= 2
        && labels.iter().all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        })
        && labels.last().is_some_and(|tld| tld.len() >= 2);
    (local_ok && domain_ok).then_some(email)
}

fn is_code(value: &str) -> bool {
    value.len() == 6 && value.bytes().all(|byte| byte.is_ascii_digit())
}

/// Uniform six digit code from the platform CSPRNG.
pub fn generate_code() -> Result<String, getrandom::Error> {
    // Rejection sampling keeps every code equally likely.
    const LIMIT: u32 = u32::MAX - (u32::MAX % 1_000_000);
    loop {
        let mut bytes = [0_u8; 4];
        getrandom::fill(&mut bytes)?;
        let value = u32::from_le_bytes(bytes);
        if value < LIMIT {
            return Ok(format!("{:06}", value % 1_000_000));
        }
    }
}

fn keyed(secret: &AuthSecret, purpose: &str, parts: &[&str]) -> HmacSha256 {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts keys of any length");
    mac.update(purpose.as_bytes());
    for part in parts {
        mac.update(b"\0");
        mac.update(part.as_bytes());
    }
    mac
}

pub fn code_digest(secret: &AuthSecret, id: &str, email: &str, code: &str) -> String {
    hex::encode(
        keyed(secret, "email-code-v1", &[id, email, code])
            .finalize()
            .into_bytes(),
    )
}

fn code_matches(secret: &AuthSecret, id: &str, email: &str, code: &str, digest: &str) -> bool {
    let Ok(expected) = hex::decode(digest) else {
        return false;
    };
    keyed(secret, "email-code-v1", &[id, email, code])
        .verify_slice(&expected)
        .is_ok()
}

fn client_digest(secret: &AuthSecret, headers: &HeaderMap) -> Option<String> {
    let client = headers.get(CLIENT_HEADER)?.to_str().ok()?.trim();
    if client.is_empty() || client.len() > 64 {
        return None;
    }
    let digest = keyed(secret, "client-v1", &[client])
        .finalize()
        .into_bytes();
    Some(hex::encode(&digest[..16]))
}

fn new_session_token() -> Result<String, getrandom::Error> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes)?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

/// Tokens carry 256 random bits, so an unkeyed digest is enough to protect them at rest.
pub fn token_digest(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

fn bearer_token(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let token = value.strip_prefix("Bearer ")?;
    (token.len() == 43
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
    .then_some(token)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_are_normalized_and_validated() {
        assert_eq!(
            normalize_email("  Name.Last+tag@Example.COM "),
            Some("name.last+tag@example.com".into())
        );
        for invalid in [
            "",
            "name",
            "name@",
            "@example.com",
            "name@example",
            "name@example.c",
            "na me@example.com",
            "name..last@example.com",
            ".name@example.com",
            "name@-example.com",
            "name@exa_mple.com",
            "\"quoted\"@example.com",
            "näme@example.com",
            "a@b@example.com",
        ] {
            assert_eq!(normalize_email(invalid), None, "{invalid:?}");
        }
        let long_local = format!("{}@example.com", "a".repeat(65));
        assert_eq!(normalize_email(&long_local), None);
    }

    #[test]
    fn codes_are_six_digits() {
        for _ in 0..200 {
            let code = generate_code().unwrap();
            assert!(is_code(&code), "{code}");
        }
        assert!(!is_code("12345"));
        assert!(!is_code("12345a"));
        assert!(!is_code("１２３４５６"));
    }

    #[test]
    fn code_digests_bind_id_address_and_secret() {
        let secret = AuthSecret::parse(Some(&"s".repeat(32))).unwrap();
        let other = AuthSecret::parse(Some(&"t".repeat(32))).unwrap();
        let digest = code_digest(&secret, "id", "a@example.com", "123456");
        assert!(code_matches(
            &secret,
            "id",
            "a@example.com",
            "123456",
            &digest
        ));
        assert!(!code_matches(
            &secret,
            "id",
            "a@example.com",
            "123457",
            &digest
        ));
        assert!(!code_matches(
            &secret,
            "id",
            "b@example.com",
            "123456",
            &digest
        ));
        assert!(!code_matches(
            &secret,
            "id2",
            "a@example.com",
            "123456",
            &digest
        ));
        assert!(!code_matches(
            &other,
            "id",
            "a@example.com",
            "123456",
            &digest
        ));
        assert!(!code_matches(
            &secret,
            "id",
            "a@example.com",
            "123456",
            "zz"
        ));
    }

    #[test]
    fn session_tokens_are_random_and_url_safe() {
        let first = new_session_token().unwrap();
        let second = new_session_token().unwrap();
        assert_ne!(first, second);
        let mut headers = HeaderMap::new();
        headers.insert(
            header::AUTHORIZATION,
            format!("Bearer {first}").parse().unwrap(),
        );
        assert_eq!(bearer_token(&headers), Some(first.as_str()));
        headers.insert(header::AUTHORIZATION, "Bearer short".parse().unwrap());
        assert_eq!(bearer_token(&headers), None);
        assert_eq!(token_digest(&first).len(), 64);
    }
}
