//! Setting or changing the signed-in account's password ([ADR 0024]). It takes a live session
//! and a proof: the current password, or a fresh code emailed to the account's own address. An
//! account without a password, such as one made while passwords were off, can only use a code:
//! a session alone never creates a lasting way in. A change ends every session of the account
//! and starts a new one for the request.
//!
//! [ADR 0024]: ../../../../docs/decisions/0024-passwords-back-on.md

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use super::{
    EmailCodeAccepted, SESSION_TTL, SessionCreated, authenticate, check_code,
    credentials::{AttemptKey, EmailCode, SessionToken},
    password::{AccountPassword, PasswordHash},
    send_code, session_digest,
};
use crate::{
    AppState, Services,
    clock::Timestamp,
    error::{ApiError, ErrorResponse},
    limits::{Exact, Window},
    mail::CodePurpose,
    store::{AccountRecord, Attempt, ChangeAuthority, CodeId, Login, NewSession, PasswordChange},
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

/// An outage in account settings' own words.
fn settings(error: ApiError) -> ApiError {
    match error {
        ApiError::AuthUnavailable => ApiError::AccountUnavailable,
        error => error,
    }
}

/// The signed-in account, once passwords are known to be on.
async fn signed_in(state: &AppState, headers: &HeaderMap) -> Result<AccountRecord, ApiError> {
    let account = authenticate(state, headers).await?.account;
    if !state.services()?.passwords {
        return Err(ApiError::PasswordsOff);
    }
    Ok(account)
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
        (status = 403, description = "Passwords are off", body = ErrorResponse),
        (status = 503, description = "Storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn password_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<PasswordStatus>, ApiError> {
    async {
        let account = signed_in(&state, &headers).await?;
        let set = current_hash(state.services()?, &account).await?.is_some();
        Ok(Json(PasswordStatus { set }))
    }
    .await
    .map_err(settings)
}

/// Emails the account a code that proves a password change. It is a sign-in code under the same
/// limits, in words that say what it is for; the address is the session's, never the request's.
#[utoipa::path(
    post,
    path = "/v1/account/password/email-code",
    tag = "account",
    security(("session" = [])),
    params(("x-dexera-client" = Option<String>, Header, description = "Visitor IP address set by the web application")),
    responses(
        (status = 202, description = "A code was sent", body = EmailCodeAccepted),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "Passwords are off", body = ErrorResponse),
        (status = 429, description = "Too many codes requested", body = ErrorResponse),
        (status = 503, description = "Email delivery or storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn request_password_code(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<(StatusCode, Json<EmailCodeAccepted>), ApiError> {
    async {
        let account = signed_in(&state, &headers).await?;
        send_code(
            state.services()?,
            &headers,
            account.email,
            CodePurpose::SetPassword,
        )
        .await
    }
    .await
    .map_err(settings)
}

/// Sets or changes the password and replaces every session of the account with a new one.
#[utoipa::path(
    put,
    path = "/v1/account/password",
    tag = "account",
    security(("session" = [])),
    request_body = PasswordChangeRequest,
    responses(
        (status = 200, description = "The password is set; every earlier session ended", body = SessionCreated),
        (status = 400, description = "Malformed request, or an invalid or unchanged password", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "Passwords are off, or the current password or the code is wrong", body = ErrorResponse),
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
    change(&state, &headers, body)
        .await
        .map(Json)
        .map_err(settings)
}

async fn change(
    state: &AppState,
    headers: &HeaderMap,
    body: Result<Json<PasswordChangeRequest>, JsonRejection>,
) -> Result<SessionCreated, ApiError> {
    let account = signed_in(state, headers).await?;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    // The same rules as sign up, checked before anything is counted or hashed.
    let password = AccountPassword::parse(&body.new_password).ok_or(ApiError::InvalidPassword)?;
    let services = state.services()?;
    let now = services.clock.now();
    // Counted before the proof is checked, so every guess spends an attempt.
    let key = AttemptKey::password_change(&services.secret, account.id);
    let key = (&key, Window::new(Exact::ChangePassword, now));
    services
        .store
        .admit_attempt(&Attempt { key, client: None })
        .await?
        .admitted(now)?;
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
    let hash = PasswordHash::new(&password)?;
    let token = SessionToken::generate()?;
    let expires_at = now + SESSION_TTL;
    let change = PasswordChange {
        authority: ChangeAuthority::Session {
            session: session_digest(headers).ok_or(ApiError::Unauthenticated)?,
            code,
        },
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
        // Another request ended the session, changed the password or spent the code first.
        authenticate(state, headers).await?;
        return Err(ApiError::PasswordChanged);
    }
    tracing::info!(first = change.expected.is_none(), "password_changed");
    Ok(SessionCreated {
        token,
        expires_at_ms: expires_at,
        account: account.into(),
        account_created: false,
    })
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
            // Without a password there is nothing to match: only a code sets the first one.
            let Some(expected) = expected else {
                return Err(ApiError::PasswordCodeRequired);
            };
            let current =
                AccountPassword::parse(password).filter(|current| expected.matches(current));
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
                    error => error,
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
        .await?
        .and_then(|(_, hash)| hash))
}
