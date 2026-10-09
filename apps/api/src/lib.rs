//! Dexera API. One axum router serves native tests and the Cloudflare Worker entry point;
//! storage, email delivery, time and providers (market data, assistant) enter through traits
//! so the router stays platform-neutral.

pub mod assistant;
pub mod auth;
pub mod clock;
pub mod config;
mod error;
mod health;
pub mod mail;
pub mod market;
pub mod mock;
mod sse;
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

use crate::{
    assistant::Assistant, clock::Clock, config::AuthSecret, mail::Mailer, market::MarketData,
    store::AuthStore,
};

/// Adapters that auth routes need. Absent services make auth and readiness report unavailable.
pub struct Services {
    pub store: Arc<dyn AuthStore>,
    pub mailer: Arc<dyn Mailer>,
    pub clock: Arc<dyn Clock>,
    pub secret: AuthSecret,
}

/// Everything the router serves from. Each domain is optional: an unconfigured domain answers
/// 503 while the others keep working.
#[derive(Clone, Default)]
pub struct AppState {
    services: Option<Arc<Services>>,
    market: Option<Arc<dyn MarketData>>,
    assistant: Option<Arc<dyn Assistant>>,
}

impl AppState {
    pub fn ready(services: impl Into<Arc<Services>>) -> Self {
        Self::unconfigured().with_services(services)
    }

    /// Serves liveness while reporting every other route as unavailable.
    pub fn unconfigured() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with_services(mut self, services: impl Into<Arc<Services>>) -> Self {
        self.services = Some(services.into());
        self
    }

    #[must_use]
    pub fn with_market(mut self, market: Arc<dyn MarketData>) -> Self {
        self.market = Some(market);
        self
    }

    #[must_use]
    pub fn with_assistant(mut self, assistant: Arc<dyn Assistant>) -> Self {
        self.assistant = Some(assistant);
        self
    }

    fn services(&self) -> Result<&Services, error::ApiError> {
        self.services
            .as_deref()
            .ok_or(error::ApiError::ServiceUnavailable)
    }

    fn market(&self) -> Result<&Arc<dyn MarketData>, error::ApiError> {
        self.market
            .as_ref()
            .ok_or(error::ApiError::MarketDataUnavailable)
    }

    fn assistant(&self) -> Result<&Arc<dyn Assistant>, error::ApiError> {
        self.assistant
            .as_ref()
            .ok_or(error::ApiError::AssistantUnavailable)
    }
}

/// Small JSON bodies by default; auth requests contain an email address and a six digit code.
/// Assistant requests carry recent chat history and set their own limit.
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
        .route("/v1/market/instruments", get(market::list_instruments))
        .route("/v1/market/candles", get(market::candles))
        .route("/v1/market/stream", get(market::stream))
        .route(
            "/v1/assistant/replies",
            post(assistant::reply).layer(DefaultBodyLimit::max(assistant::BODY_LIMIT_BYTES)),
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
        description = "Internal API behind the Dexera web application: email code authentication, market data and the contextual assistant. Market data and assistant replies come from local mock providers; no trading, wallet or real provider integration is implemented."
    ),
    paths(
        health::liveness,
        health::readiness,
        auth::request_code,
        auth::create_session,
        auth::current_session,
        auth::delete_session,
        market::list_instruments,
        market::candles,
        market::stream,
        assistant::reply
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
        error::ErrorResponse,
        market::InstrumentId,
        market::Instrument,
        market::InstrumentList,
        market::Candle,
        market::CandleSeries,
        market::Ticker,
        market::MarketEvent,
        assistant::AssistantRequest,
        assistant::AssistantContext,
        assistant::ChatMessage,
        assistant::Citation,
        assistant::ToolCall,
        assistant::AssistantEvent
    )),
    modifiers(&SessionSecurity),
    tags(
        (name = "infrastructure", description = "Process health and readiness"),
        (name = "auth", description = "Email code sign in and server-side sessions"),
        (name = "market", description = "Instruments, candle history and live updates"),
        (name = "assistant", description = "Contextual answers that cite their evidence")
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
