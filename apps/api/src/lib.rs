//! Dexera API. One axum router serves native tests and the Cloudflare Worker entry point;
//! storage, email delivery, time and providers (market data, assistant) enter through traits
//! so the router stays platform-neutral.

pub mod alerts;
pub mod assistant;
pub mod auth;
pub mod avatar;
pub mod chat;
pub mod clock;
pub mod config;
mod error;
mod health;
pub mod mail;
pub mod market;
pub mod mock;
pub mod notifications;
pub mod plan;
pub mod portfolio;
mod schema;
pub mod sql;
pub mod sse;
pub mod store;
pub mod telemetry;
pub mod watchlists;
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
    alerts::AlertServices,
    assistant::Assistant,
    auth::username,
    avatar::store::PictureStore,
    chat::ChatServices,
    clock::Clock,
    config::AuthSecret,
    mail::Mailer,
    market::{MarketData, logo},
    notifications::store::NotificationStore,
    store::AuthStore,
};

/// Adapters that auth routes need. Absent services make auth and readiness report unavailable.
pub struct Services {
    pub store: Arc<dyn AuthStore>,
    pub mailer: Arc<dyn Mailer>,
    pub clock: Arc<dyn Clock>,
    pub secret: AuthSecret,
    /// Whether sign up and sign in use passwords. While false no request hashes one.
    pub passwords: bool,
}

/// Everything the router serves from. Each domain is optional: an unconfigured domain answers
/// 503 while the others keep working.
#[derive(Clone, Default)]
pub struct AppState {
    services: Option<Arc<Services>>,
    market: Option<Arc<dyn MarketData>>,
    assistant: Option<Arc<dyn Assistant>>,
    chat: Option<Arc<ChatServices>>,
    alerts: Option<Arc<AlertServices>>,
    notifications: Option<Arc<dyn NotificationStore>>,
    pictures: Option<Arc<dyn PictureStore>>,
    portfolio: Option<Arc<portfolio::PortfolioServices>>,
    watchlists: Option<Arc<dyn watchlists::WatchlistStore>>,
}

impl AppState {
    #[must_use]
    pub fn with_watchlists(mut self, store: Arc<dyn watchlists::WatchlistStore>) -> Self {
        self.watchlists = Some(store);
        self
    }

    fn watchlists(&self) -> Result<&Arc<dyn watchlists::WatchlistStore>, error::ApiError> {
        self.watchlists
            .as_ref()
            .ok_or(error::ApiError::WatchlistsUnavailable)
    }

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

    #[must_use]
    pub fn with_chat(mut self, chat: impl Into<Arc<ChatServices>>) -> Self {
        self.chat = Some(chat.into());
        self
    }

    /// Alerts evaluate against market data, so their streams also need `with_market`.
    #[must_use]
    pub fn with_alerts(mut self, alerts: impl Into<Arc<AlertServices>>) -> Self {
        self.alerts = Some(alerts.into());
        self
    }

    /// The notification center reads what alerts and chat write, so it shares their storage.
    #[must_use]
    pub fn with_notifications(mut self, notifications: Arc<dyn NotificationStore>) -> Self {
        self.notifications = Some(notifications);
        self
    }

    /// Profile pictures need accounts, so they also need `with_services`.
    #[must_use]
    pub fn with_pictures(mut self, pictures: Arc<dyn PictureStore>) -> Self {
        self.pictures = Some(pictures);
        self
    }

    #[must_use]
    pub fn with_portfolio(
        mut self,
        services: impl Into<Arc<portfolio::PortfolioServices>>,
    ) -> Self {
        self.portfolio = Some(services.into());
        self
    }

    fn portfolio(&self) -> Result<&Arc<portfolio::PortfolioServices>, error::ApiError> {
        self.portfolio
            .as_ref()
            .ok_or(error::ApiError::PortfolioUnavailable)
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

    fn chat(&self) -> Result<&ChatServices, error::ApiError> {
        self.chat.as_deref().ok_or(error::ApiError::ChatUnavailable)
    }

    fn alerts(&self) -> Result<&AlertServices, error::ApiError> {
        self.alerts
            .as_deref()
            .ok_or(error::ApiError::AlertsUnavailable)
    }

    fn notifications(&self) -> Result<&Arc<dyn NotificationStore>, error::ApiError> {
        self.notifications
            .as_ref()
            .ok_or(error::ApiError::NotificationsUnavailable)
    }

    fn pictures(&self) -> Result<&Arc<dyn PictureStore>, error::ApiError> {
        self.pictures
            .as_ref()
            .ok_or(error::ApiError::PicturesUnavailable)
    }
}

/// Small JSON bodies by default; auth requests contain an email address, a username, a password
/// and a six digit code.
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
    auth::register,
    auth::create_session,
    auth::create_password_session,
    auth::current_session,
    auth::delete_session,
    username::change_username,
    avatar::upload_avatar.layer(DefaultBodyLimit::max(avatar::AVATAR_BODY_LIMIT_BYTES)),
    avatar::delete_avatar,
    avatar::get_avatar,
    portfolio::portfolio_snapshot,
    portfolio::portfolio_stream,
    market::list_instruments,
    market::candles,
    market::stream,
    logo::get_logo,
    assistant::reply.layer(DefaultBodyLimit::max(assistant::BODY_LIMIT_BYTES)),
    chat::list_rooms,
    chat::create_room,
    chat::delete_room,
    chat::join_room,
    chat::room_messages,
    chat::post_message.layer(DefaultBodyLimit::max(chat::MESSAGE_BODY_LIMIT_BYTES)),
    chat::edit_message.layer(DefaultBodyLimit::max(chat::MESSAGE_BODY_LIMIT_BYTES)),
    chat::delete_message,
    chat::add_reaction,
    chat::remove_reaction,
    chat::start_typing,
    chat::stop_typing,
    chat::room_stream,
    alerts::list_alerts,
    alerts::create_alert,
    alerts::edit_alert,
    alerts::restart_alert,
    alerts::restart_alerts,
    alerts::delete_alert,
    alerts::delete_alerts,
    alerts::alert_stream,
    notifications::list_notifications,
    notifications::mark_notifications,
    notifications::clear_notifications,
    notifications::mark_notification,
    notifications::delete_notification,
    watchlists::get_watchlists,
    watchlists::put_watchlists.layer(DefaultBodyLimit::max(watchlists::BODY_LIMIT_BYTES)),
    watchlists::watchlist_quotes,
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
        description = "Internal API behind the Dexera web application: sign up and sign in with an email code (passwords are off), profile pictures, portfolio accounting, market data, the contextual assistant, chat rooms between people, alerts on market values, and notifications of alerts and chat mentions. Market data comes from Hyperliquid's public API (or a local mock); portfolio records and assistant replies come from local mock providers. No trading or wallet integration is implemented."
    ),
    components(schemas(portfolio::PortfolioOutcome, avatar::AvatarType)),
    modifiers(&SessionSecurity),
    tags(
        (name = "infrastructure", description = "Process health and readiness"),
        (name = "auth", description = "Sign up, sign in with an email code (passwords are off), and server-side sessions"),
        (name = "account", description = "The signed-in account: username and profile picture"),
        (name = "portfolio", description = "Account portfolio, calculations and live snapshots"),
        (name = "watchlists", description = "Account-owned market lists and batched prices"),
        (name = "market", description = "Instruments, candle history and live updates"),
        (name = "assistant", description = "Contextual answers that cite their evidence"),
        (name = "chat", description = "Public and private rooms where people chat"),
        (name = "alerts", description = "Alerts on market values, and the stream that evaluates them and sends new notifications"),
        (name = "notifications", description = "Alerts that triggered and chat messages that mention the person")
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
                        .description(Some(
                            "Session token returned by sign up and the sign-in routes",
                        ))
                        .build(),
                ),
            );
        }
    }
}

/// Values clients need beyond the schemas, under the document's `x-dexera` extension:
/// `passwords_enabled`, `limits` they enforce before sending, and the `errors` the web application answers with
/// itself, in the API's wording.
fn client_constants() -> Value {
    json!({
        "passwords_enabled": auth::password::PASSWORDS_ENABLED,
        "limits": {
            "body_bytes": BODY_LIMIT_BYTES,
            "assistant_body_bytes": assistant::BODY_LIMIT_BYTES,
            "assistant_messages": assistant::MAX_MESSAGES,
            "assistant_message_chars": assistant::MAX_MESSAGE_CHARS,
            "portfolio_observations": portfolio::MAX_OBSERVATIONS,
            "portfolio_trades": portfolio::MAX_TRADES,
            "portfolio_assets": portfolio::MAX_ASSETS,
            "portfolio_search_chars": portfolio::MAX_SEARCH_CHARS,
            "candles": market::MAX_CANDLES,
            "default_candles": market::DEFAULT_CANDLES,
            "watchlists": watchlists::MAX_LISTS,
            "watchlist_markets": watchlists::MAX_MARKETS,
            "watchlist_name_chars": watchlists::MAX_NAME_CHARS,
            "watchlist_body_bytes": watchlists::BODY_LIMIT_BYTES,
            "watchlist_favorites_id": watchlists::FAVORITES_ID,
            "watchlist_favorites_name": watchlists::FAVORITES_NAME,
            "room_message_chars": chat::MAX_MESSAGE_CHARS,
            "room_message_body_bytes": chat::MESSAGE_BODY_LIMIT_BYTES,
            "room_typing_seconds": chat::TYPING_TTL.as_secs(),
            "alerts": alerts::MAX_ALERTS,
            "alert_message_chars": alerts::MAX_MESSAGE_CHARS,
            "alert_expiry_days": alerts::MAX_EXPIRY.as_secs() / clock::DAY.as_secs(),
            "alert_refire_seconds": alerts::REFIRE_INTERVAL.as_secs(),
            // Whole numbers, exported as integers so the document reads back the same.
            "alert_level_max": alerts::MAX_LEVEL as u64,
            "alert_change_min": *alerts::CHANGE_LEVELS.start() as i64,
            "alert_change_max": *alerts::CHANGE_LEVELS.end() as i64,
            "avatar_bytes": avatar::MAX_AVATAR_BYTES,
            "avatar_body_bytes": avatar::AVATAR_BODY_LIMIT_BYTES,
            "password_min_chars": auth::password::AccountPassword::MIN_CHARS,
            "password_max_chars": auth::password::AccountPassword::MAX_CHARS,
            "room_name_min_chars": chat::ROOM_NAME_CHARS.start(),
            "room_name_max_chars": chat::ROOM_NAME_CHARS.end(),
            "room_password_min_chars": auth::credentials::RoomPassword::MIN_CHARS,
            "room_password_max_chars": auth::credentials::RoomPassword::MAX_CHARS,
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
    pub reads: Value,
}

pub fn contracts() -> Contracts {
    Contracts {
        openapi: openapi(),
        settings: config::manifest(),
        reads: plan::manifest(),
    }
}
