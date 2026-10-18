//! Sign up, sign in with an email code or a password, and server-side sessions.
//!
//! Signing up takes an address, a unique username and a password, and an emailed code proves
//! the address before the account exists. People then sign in with a code sent to their
//! address, or with their username or address and password.
//!
//! Codes and session tokens are stored only as digests and passwords only as Argon2id hashes.
//! Codes are bound to one address, expire after ten minutes, allow five attempts and are rate
//! limited per address and client. Password attempts are limited per username or address and
//! per client. Limits are enforced by the store in the same atomic step that counts a request.

pub mod credentials;
pub mod password;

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
    clock::{DAY, Timestamp, days, whole_seconds},
    error::{ApiError, ErrorResponse},
    mail::sign_in_code_email,
    store::{
        AccountId, AccountRecord, AttemptLimits, AvatarId, CodeActivity, CodeId, CodeLimits, Login,
        NewAccount, NewEmailCode, NewSession, PasswordChange, Registered, RequestWindow,
        SessionRecord, StoreResult,
    },
};
use credentials::{
    ClientDigest, CodeDigest, EmailAddress, EmailCode, LoginDigest, SessionToken, TokenDigest,
    Username,
};
use password::{AccountPassword, PasswordHash};

/// Internal header the web application sets to the visitor's IP address.
/// The API is reachable only through the web Worker's service binding.
pub const CLIENT_HEADER: &str = "x-dexera-client";

pub const CODE_TTL: Duration = Duration::from_secs(10 * 60);
pub const RESEND_COOLDOWN: Duration = Duration::from_secs(30);
pub const RATE_WINDOW: Duration = Duration::from_secs(60 * 60);
pub const MAX_CODES_PER_EMAIL: u32 = 5;
pub const MAX_CODES_PER_CLIENT: u32 = 20;
pub const MAX_CODE_ATTEMPTS: u32 = 5;
pub const SESSION_TTL: Duration = days(30);
/// Password sign-in attempts are counted over this window.
pub const PASSWORD_WINDOW: Duration = Duration::from_secs(15 * 60);
pub const MAX_PASSWORD_ATTEMPTS_PER_LOGIN: u32 = 10;
pub const MAX_PASSWORD_ATTEMPTS_PER_CLIENT: u32 = 30;
/// Codes and password attempts outlive every rate-limit window by this long before the daily
/// cleanup removes them.
pub const CODE_RETENTION: Duration = DAY;

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct EmailCodeRequest {
    // Parsed by the handler so a malformed address gets its own error code.
    #[schema(value_type = EmailAddress)]
    email: String,
    /// When signing up, the username to create: a malformed or taken name is refused before
    /// any email is sent.
    #[serde(default)]
    #[schema(value_type = Option<Username>)]
    username: Option<String>,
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

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RegistrationRequest {
    #[schema(value_type = EmailAddress)]
    email: String,
    #[schema(value_type = EmailCode)]
    code: String,
    #[schema(value_type = Username)]
    username: String,
    #[schema(value_type = AccountPassword)]
    password: String,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PasswordSessionRequest {
    /// The account's username or email address.
    #[schema(min_length = 1, max_length = 254)]
    login: String,
    #[schema(value_type = AccountPassword)]
    password: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct Account {
    email: EmailAddress,
    /// Absent only for an account made before sign up asked for a username; signing up again
    /// with its address adds one.
    #[serde(skip_serializing_if = "Option::is_none")]
    username: Option<Username>,
    /// The account's profile picture, if it has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    avatar: Option<AvatarId>,
}

impl From<AccountRecord> for Account {
    fn from(account: AccountRecord) -> Self {
        Self {
            email: account.email,
            username: account.username,
            avatar: account.avatar,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SessionCreated {
    token: SessionToken,
    expires_at_ms: Timestamp,
    account: Account,
    /// True when this request created the account (sign up).
    account_created: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SessionResponse {
    account: Account,
    expires_at_ms: Timestamp,
}

/// Sends a six digit code to the address, to sign in or to confirm a sign up. When signing up,
/// the username is checked first.
#[utoipa::path(
    post,
    path = "/v1/auth/email-codes",
    tag = "auth",
    request_body = EmailCodeRequest,
    params(("x-dexera-client" = Option<String>, Header, description = "Visitor IP address set by the web application")),
    responses(
        (status = 202, description = "A code was sent", body = EmailCodeAccepted),
        (status = 400, description = "Malformed request, email address or username", body = ErrorResponse),
        (status = 409, description = "The username is taken", body = ErrorResponse),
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
    let username = body
        .username
        .as_deref()
        .map(|name| Username::parse(name).ok_or(ApiError::InvalidUsername))
        .transpose()?;
    let services = state.services()?;
    if let Some(username) = &username {
        ensure_available(services, username).await?;
    }
    let now = services.clock.now();
    let client = client_digest(services, &headers);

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

/// Signs in with the latest code sent to the address and starts a 30 day session. The code
/// only signs in to an existing account; sign up creates accounts.
#[utoipa::path(
    post,
    path = "/v1/auth/session",
    tag = "auth",
    request_body = SessionRequest,
    responses(
        (status = 201, description = "Signed in", body = SessionCreated),
        (status = 400, description = "Malformed request", body = ErrorResponse),
        (status = 401, description = "Wrong, expired or used code", body = ErrorResponse),
        (status = 404, description = "The code was right, but no account uses the address", body = ErrorResponse),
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
    let id = check_code(services, &email, &code, now).await?;
    use_code(services, id, now).await?;
    // The code proved the address, so saying it has no account reveals nothing new.
    let account = services
        .store
        .account_by_email(&email)
        .await?
        .ok_or(ApiError::NoAccount)?;
    start_session(services, account, false, "email_code", None).await
}

/// Signs up: the latest code sent to the address proves it, and the account is created with
/// the username and password. An account made before usernames existed gets them instead.
#[utoipa::path(
    post,
    path = "/v1/auth/accounts",
    tag = "auth",
    request_body = RegistrationRequest,
    responses(
        (status = 201, description = "The account was created and signed in", body = SessionCreated),
        (status = 400, description = "Malformed request, username or password", body = ErrorResponse),
        (status = 401, description = "Wrong, expired or used code", body = ErrorResponse),
        (status = 409, description = "The username is taken, or the address already has an account", body = ErrorResponse),
        (status = 429, description = "Attempt limit reached for this code", body = ErrorResponse),
        (status = 503, description = "Storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn register(
    State(state): State<AppState>,
    body: Result<Json<RegistrationRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<SessionCreated>), ApiError> {
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let email = EmailAddress::parse(&body.email).ok_or(ApiError::InvalidEmail)?;
    let code = EmailCode::parse(&body.code).ok_or(ApiError::InvalidCode)?;
    let username = Username::parse(&body.username).ok_or(ApiError::InvalidUsername)?;
    let password = AccountPassword::parse(&body.password).ok_or(ApiError::InvalidPassword)?;
    let services = state.services()?;
    // A taken name is refused before the code is checked, so no attempt is spent on it.
    ensure_available(services, &username).await?;
    let now = services.clock.now();
    let id = check_code(services, &email, &code, now).await?;
    let hash = PasswordHash::new(&password)?;
    // The code is spent in the same step that stores the account, so a refusal leaves it
    // usable: with a name taken meanwhile the person can choose another, and an address that
    // already has an account can sign in with it.
    let registered = services
        .store
        .register_account(
            &NewAccount {
                id: AccountId::new(),
                email,
                username,
                password: hash,
                created_at: now,
            },
            id,
            now,
        )
        .await?;
    let (account, created) = match registered {
        Registered::Created(account) => (account, true),
        Registered::Completed(account) => (account, false),
        // The code proved the address, so saying it has an account reveals nothing new.
        Registered::EmailTaken => return Err(ApiError::AccountExists),
        Registered::UsernameTaken => return Err(ApiError::UsernameTaken),
        Registered::CodeUsed => return Err(ApiError::InvalidCode),
    };
    start_session(services, account, created, "sign_up", None).await
}

/// Signs in with a username or email address and the account's password. Any mismatch gets
/// the same refusal, and attempts are limited per username or address and per client.
#[utoipa::path(
    post,
    path = "/v1/auth/password-session",
    tag = "auth",
    request_body = PasswordSessionRequest,
    params(("x-dexera-client" = Option<String>, Header, description = "Visitor IP address set by the web application")),
    responses(
        (status = 201, description = "Signed in", body = SessionCreated),
        (status = 400, description = "Malformed request", body = ErrorResponse),
        (status = 401, description = "No account matches that username or address and password", body = ErrorResponse),
        (status = 429, description = "Too many attempts", body = ErrorResponse),
        (status = 503, description = "Storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn create_password_session(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<PasswordSessionRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<SessionCreated>), ApiError> {
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let services = state.services()?;
    let (Some(login), Some(password)) = (
        Login::parse(&body.login),
        AccountPassword::parse(&body.password),
    ) else {
        // Nothing that could match: refused without counting an attempt or hashing.
        return Err(ApiError::InvalidCredentials);
    };
    let now = services.clock.now();
    let limits = AttemptLimits {
        window_start: now - PASSWORD_WINDOW,
        max_per_login: MAX_PASSWORD_ATTEMPTS_PER_LOGIN,
        max_per_client: MAX_PASSWORD_ATTEMPTS_PER_CLIENT,
    };
    // Counted before the password is checked, so every guess spends an attempt.
    if !services
        .store
        .reserve_password_attempt(
            &LoginDigest::new(&services.secret, &login.key()),
            client_digest(services, &headers).as_ref(),
            now,
            &limits,
        )
        .await?
    {
        tracing::warn!("password_sign_in_rate_limited");
        return Err(ApiError::SignInRateLimited {
            retry_after: PASSWORD_WINDOW,
        });
    }
    let found = services.store.password_account(&login).await?;
    let Some((account, Some(hash))) = found else {
        // An unknown name or an account without a password costs the same as a wrong one.
        PasswordHash::check_nothing(&password);
        tracing::info!("password_sign_in_refused");
        return Err(ApiError::InvalidCredentials);
    };
    if !hash.matches(&password) {
        tracing::info!("password_sign_in_refused");
        return Err(ApiError::InvalidCredentials);
    }
    start_session(services, account, false, "password", Some(&hash)).await
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UsernameUpdate {
    #[schema(value_type = Username)]
    username: String,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PasswordUpdate {
    #[schema(value_type = AccountPassword)]
    current_password: String,
    #[schema(value_type = AccountPassword)]
    new_password: String,
}

#[utoipa::path(
    put, path = "/v1/account/username", tag = "account", security(("session" = [])), request_body = UsernameUpdate,
    responses((status = 200, description = "Username updated", body = Account),
        (status = 400, description = "Invalid username", body = ErrorResponse),
        (status = 401, description = "Sign in required", body = ErrorResponse),
        (status = 409, description = "Username taken or reserved", body = ErrorResponse),
        (status = 503, description = "Storage unavailable", body = ErrorResponse))
)]
pub async fn update_username(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<UsernameUpdate>, JsonRejection>,
) -> Result<Json<Account>, ApiError> {
    let session = authenticate(&state, &headers).await?;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let username = Username::parse(&body.username).ok_or(ApiError::InvalidUsername)?;
    if username.is_reserved() {
        return Err(ApiError::UsernameTaken);
    }
    let services = state.services()?;
    let token = session_digest(&headers).ok_or(ApiError::Unauthenticated)?;
    if !services
        .store
        .update_username(session.account.id, &token, &username, services.clock.now())
        .await?
    {
        authenticate(&state, &headers).await?;
        return Err(ApiError::UsernameTaken);
    }
    let mut account = session.account;
    account.username = Some(username);
    tracing::info!("account_username_updated");
    Ok(Json(account.into()))
}

#[utoipa::path(
    put, path = "/v1/account/password", tag = "account", security(("session" = [])), request_body = PasswordUpdate,
    responses((status = 200, description = "Password and session replaced", body = SessionCreated),
        (status = 400, description = "Invalid or unchanged new password", body = ErrorResponse),
        (status = 401, description = "Sign in required", body = ErrorResponse),
        (status = 403, description = "Current password incorrect", body = ErrorResponse),
        (status = 409, description = "Concurrent credential change", body = ErrorResponse),
        (status = 429, description = "Too many attempts", body = ErrorResponse),
        (status = 503, description = "Storage unavailable", body = ErrorResponse))
)]
pub async fn update_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<PasswordUpdate>, JsonRejection>,
) -> Result<Json<SessionCreated>, ApiError> {
    let session = authenticate(&state, &headers).await?;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let services = state.services()?;
    let new_password =
        AccountPassword::parse(&body.new_password).ok_or(ApiError::InvalidPassword)?;
    let current =
        AccountPassword::parse(&body.current_password).ok_or(ApiError::CurrentPasswordIncorrect)?;
    let now = services.clock.now();
    let limits = AttemptLimits {
        window_start: now - PASSWORD_WINDOW,
        max_per_login: MAX_PASSWORD_ATTEMPTS_PER_LOGIN,
        max_per_client: MAX_PASSWORD_ATTEMPTS_PER_CLIENT,
    };
    // Use the stable address, so renaming a username never resets these limits.
    if !services
        .store
        .reserve_password_attempt(
            &LoginDigest::new(&services.secret, session.account.email.as_str()),
            client_digest(services, &headers).as_ref(),
            now,
            &limits,
        )
        .await?
    {
        return Err(ApiError::SignInRateLimited {
            retry_after: PASSWORD_WINDOW,
        });
    }
    let found = services
        .store
        .password_account(&Login::Email(session.account.email.clone()))
        .await?;
    let Some((account, Some(expected_hash))) = found else {
        PasswordHash::check_nothing(&current);
        return Err(ApiError::CurrentPasswordIncorrect);
    };
    if !expected_hash.matches(&current) {
        return Err(ApiError::CurrentPasswordIncorrect);
    }
    if new_password == current {
        return Err(ApiError::PasswordUnchanged);
    }
    let password_hash = PasswordHash::new(&new_password)?;
    let now = services.clock.now();
    let token = SessionToken::generate()?;
    let expires_at = now + SESSION_TTL;
    let change = PasswordChange {
        previous_session: session_digest(&headers).ok_or(ApiError::Unauthenticated)?,
        expected_hash,
        password_hash,
        replacement: NewSession {
            token: token.digest(),
            account: account.id,
            created_at: now,
            expires_at,
        },
    };
    if !services.store.change_password(&change).await? {
        return Err(ApiError::CredentialsChanged);
    }
    tracing::info!("account_password_updated");
    Ok(Json(SessionCreated {
        token,
        expires_at_ms: expires_at,
        account: account.into(),
        account_created: false,
    }))
}

/// Refuses a username that another account has, or one reserved for Dexera.
async fn ensure_available(services: &Services, username: &Username) -> Result<(), ApiError> {
    if username.is_reserved() || services.store.username_taken(&username.key()).await? {
        return Err(ApiError::UsernameTaken);
    }
    Ok(())
}

/// Checks the newest code for the address, spending one of its attempts, and returns its id.
async fn check_code(
    services: &Services,
    email: &EmailAddress,
    code: &EmailCode,
    now: Timestamp,
) -> Result<CodeId, ApiError> {
    let active = services
        .store
        .latest_active_code(email, now)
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
        .matches(&services.secret, &active.id, email, code)
    {
        tracing::info!("email_code_mismatch");
        return Err(ApiError::InvalidCode);
    }
    Ok(active.id)
}

/// Marks a checked code used; a concurrent request that used it first wins.
async fn use_code(services: &Services, id: CodeId, now: Timestamp) -> Result<(), ApiError> {
    if services.store.consume_code(id, now).await? {
        Ok(())
    } else {
        Err(ApiError::InvalidCode)
    }
}

async fn start_session(
    services: &Services,
    account: AccountRecord,
    account_created: bool,
    method: &'static str,
    expected_hash: Option<&PasswordHash>,
) -> Result<(StatusCode, Json<SessionCreated>), ApiError> {
    let now = services.clock.now();
    let token = SessionToken::generate()?;
    let expires_at = now + SESSION_TTL;
    let session = NewSession {
        token: token.digest(),
        account: account.id,
        created_at: now,
        expires_at,
    };
    if let Some(hash) = expected_hash {
        if !services
            .store
            .insert_password_session(&session, hash)
            .await?
        {
            return Err(ApiError::InvalidCredentials);
        }
    } else {
        services.store.insert_session(&session).await?;
    }
    tracing::info!(account_created, method, "session_created");
    Ok((
        StatusCode::CREATED,
        Json(SessionCreated {
            token,
            expires_at_ms: expires_at,
            account: account.into(),
            account_created,
        }),
    ))
}

fn client_digest(services: &Services, headers: &HeaderMap) -> Option<ClientDigest> {
    headers
        .get(CLIENT_HEADER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| ClientDigest::new(&services.secret, value))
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
    let session = authenticate(&state, &headers).await?;
    Ok(Json(SessionResponse {
        account: session.account.into(),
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

/// The live session behind the request's bearer token, for routes that require sign in.
pub(crate) async fn authenticate(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<SessionRecord, ApiError> {
    let token = session_digest(headers).ok_or(ApiError::Unauthenticated)?;
    let services = state.services()?;
    services
        .store
        .session(&token, services.clock.now())
        .await?
        .ok_or(ApiError::Unauthenticated)
}

/// The request's bearer token as sessions are stored, for a stream that checks its session
/// again as it runs.
pub(crate) fn session_digest(headers: &HeaderMap) -> Option<TokenDigest> {
    bearer_token(headers).map(|token| token.digest())
}

/// Removes codes and password attempts past their retention and expired sessions. Run by the
/// daily cron.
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
