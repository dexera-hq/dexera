//! Dexera API. One axum router serves native tests and the Cloudflare Worker entry point;
//! storage, email delivery and time enter through traits so the router stays platform-neutral.

pub mod auth;
pub mod clock;
pub mod config;
mod error;
mod health;
pub mod mail;
pub mod store;
pub mod telemetry;
#[cfg(target_arch = "wasm32")]
mod worker_entry;

use std::sync::Arc;

use axum::{
    Router,
    extract::DefaultBodyLimit,
    middleware,
    routing::{get, post},
};
use utoipa::{
    Modify, OpenApi,
    openapi::security::{HttpAuthScheme, HttpBuilder, SecurityScheme},
};

use crate::{clock::Clock, config::AuthSecret, mail::Mailer, store::AuthStore};

/// Adapters that auth routes need. Absent services make auth and readiness report unavailable.
pub struct Services {
    pub store: Arc<dyn AuthStore>,
    pub mailer: Arc<dyn Mailer>,
    pub clock: Arc<dyn Clock>,
    pub secret: AuthSecret,
}

#[derive(Clone)]
pub struct AppState {
    services: Option<Arc<Services>>,
}

impl AppState {
    pub fn ready(services: impl Into<Arc<Services>>) -> Self {
        Self {
            services: Some(services.into()),
        }
    }

    /// Serves liveness while reporting auth and readiness as unavailable.
    pub fn unconfigured() -> Self {
        Self { services: None }
    }

    fn services(&self) -> Result<&Services, error::ApiError> {
        self.services
            .as_deref()
            .ok_or(error::ApiError::ServiceUnavailable)
    }
}

/// Small JSON bodies only; auth requests contain an email address and a six digit code.
const BODY_LIMIT_BYTES: usize = 4 * 1024;

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(health::liveness))
        .route("/readyz", get(health::readiness))
        .route("/v1/auth/email-codes", post(auth::request_code))
        .route(
            "/v1/auth/session",
            post(auth::create_session)
                .get(auth::current_session)
                .delete(auth::delete_session),
        )
        .layer(DefaultBodyLimit::max(BODY_LIMIT_BYTES))
        .layer(middleware::from_fn(telemetry::request_context))
        .with_state(state)
}

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Dexera API",
        version = "0.1.0",
        description = "Internal API behind the Dexera web application. Email code authentication and health only; no trading, wallet or provider integration is implemented."
    ),
    paths(
        health::liveness,
        health::readiness,
        auth::request_code,
        auth::create_session,
        auth::current_session,
        auth::delete_session
    ),
    components(schemas(
        health::HealthResponse,
        auth::EmailCodeRequest,
        auth::EmailCodeAccepted,
        auth::SessionRequest,
        auth::SessionCreated,
        auth::SessionResponse,
        auth::Account,
        auth::credentials::EmailAddress,
        auth::credentials::EmailCode,
        auth::credentials::SessionToken,
        clock::Timestamp,
        error::ErrorResponse
    )),
    modifiers(&SessionSecurity),
    tags(
        (name = "infrastructure", description = "Process health and readiness"),
        (name = "auth", description = "Email code sign in and server-side sessions")
    )
)]
struct ApiDoc;

struct SessionSecurity;

impl Modify for SessionSecurity {
    fn modify(&self, document: &mut utoipa::openapi::OpenApi) {
        if let Some(components) = document.components.as_mut() {
            components.add_security_scheme(
                "session",
                SecurityScheme::Http(
                    HttpBuilder::new()
                        .scheme(HttpAuthScheme::Bearer)
                        .description(Some("Session token returned by POST /v1/auth/session"))
                        .build(),
                ),
            );
        }
    }
}

pub fn openapi() -> utoipa::openapi::OpenApi {
    let mut document = ApiDoc::openapi();
    // Utoipa derives an empty license from Cargo; licensing has not been chosen yet.
    document.info.license = None;
    document
}
