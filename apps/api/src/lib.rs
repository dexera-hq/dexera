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
mod schema;
mod sse;
pub mod store;
pub mod telemetry;
#[cfg(target_arch = "wasm32")]
mod worker_entry;

use std::sync::Arc;

use axum::{Router, extract::DefaultBodyLimit, middleware, routing::MethodRouter};
use serde::Serialize;
use serde_json::{Value, json};
use utoipa::{
    Modify, OpenApi,
    openapi::{
        extensions::Extensions,
        security::{HttpAuthScheme, HttpBuilder, SecurityScheme},
    },
};
use utoipa_axum::{
    router::{OpenApiRouter, UtoipaMethodRouterExt},
    routes,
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
            .ok_or(error::ApiError::AuthUnavailable)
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

/// Declares every route once, as its handler (and an optional layer); the handler's
/// `utoipa::path` holds its path and methods. Expands to `routes`, which serves them from the
/// path and methods alone, and `documented`, which also collects their operations and schemas
/// for the document. The Worker builds only `routes`, so cold starts never build the document.
macro_rules! api {
    ($($module:ident::$handler:ident $(.layer($layer:expr))?),* $(,)?) => {
        fn routes() -> Router<AppState> {
            use utoipa::Path as _;
            use utoipa_axum::PathItemExt as _;
            Router::new()$(.route(
                &utoipa_axum::paste!($module::[<__path_ $handler>]::path()),
                utoipa_axum::paste!($module::[<__path_ $handler>]::methods())
                    .iter()
                    .fold(MethodRouter::new(), |router, method| {
                        router.on(method.to_method_filter(), $module::$handler)
                    })
                    $(.layer($layer))?,
            ))*
        }

        fn documented() -> OpenApiRouter<AppState> {
            OpenApiRouter::with_openapi(ApiDoc::openapi())
                $(.routes(routes!($module::$handler)$(.layer($layer))?))*
        }
    };
}

api!(
    health::liveness,
    health::readiness,
    auth::request_code,
    auth::create_session,
    auth::current_session,
    auth::delete_session,
    market::list_instruments,
    market::candles,
    market::stream,
    assistant::reply.layer(DefaultBodyLimit::max(assistant::BODY_LIMIT_BYTES)),
);

pub fn router(state: AppState) -> Router {
    routes()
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

/// Values clients need beyond the schemas, under the document's `x-dexera` extension:
/// `limits` they enforce before sending, and the `errors` the web application answers with
/// itself, in the API's wording.
fn client_constants() -> Value {
    json!({
        "limits": {
            "body_bytes": BODY_LIMIT_BYTES,
            "assistant_body_bytes": assistant::BODY_LIMIT_BYTES,
            "assistant_messages": assistant::MAX_MESSAGES,
            "assistant_message_chars": assistant::MAX_MESSAGE_CHARS,
            "candles": market::MAX_CANDLES,
            "default_candles": market::DEFAULT_CANDLES,
        },
        "errors": error::ApiError::shared(),
    })
}

pub fn openapi() -> utoipa::openapi::OpenApi {
    let (_, mut document) = documented().split_for_parts();
    // Utoipa derives an empty license from Cargo; licensing has not been chosen yet.
    document.info.license = None;
    document.extensions = Some(
        Extensions::builder()
            .add("x-dexera", client_constants())
            .build(),
    );
    document
}

/// Everything `pnpm contracts:generate` writes: the OpenAPI document and the configuration
/// manifest the scripts read.
#[derive(Serialize)]
pub struct Contracts {
    pub openapi: utoipa::openapi::OpenApi,
    pub settings: Value,
}

pub fn contracts() -> Contracts {
    Contracts {
        openapi: openapi(),
        settings: config::manifest(),
    }
}
