//! Dexera API. One axum router serves native tests and the Cloudflare Worker entry point;
//! storage, email delivery, time and providers (market data, assistant) enter through traits
//! so the router stays platform-neutral.

// `client_constants` is one `json!`.
#![recursion_limit = "256"]

pub mod alerts;
pub mod assistant;
pub mod auth;
pub mod avatar;
pub mod budget;
pub mod chat;
pub mod clock;
pub mod config;
mod error;
mod health;
pub mod intelligence;
pub mod limits;
pub mod mail;
pub mod market;
pub mod mock;
pub mod moderation;
pub mod notifications;
pub mod plan;
pub mod portfolio;
mod schema;
pub mod sql;
pub mod sse;
pub mod store;
pub mod telemetry;
pub mod waitlist;
pub mod wallets;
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
        ContentBuilder, HttpMethod, Ref, ResponseBuilder,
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
    auth::{account_password, password_reset, username},
    avatar::store::PictureStore,
    chat::ChatServices,
    clock::Clock,
    config::AuthSecret,
    intelligence::{calendar, funding, outlook, positioning, stats as statistics},
    limits::{ANONYMOUS, ASSET, AUTH, EXPENSIVE, POST, Policy, READ, STREAM, WRITE},
    mail::Mailer,
    market::{MarketData, logo},
    moderation::{blocks, platform, reports, room},
    notifications::store::NotificationStore,
    store::AuthStore,
    waitlist::WaitlistStore,
    watchlists::WatchlistServices,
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
    watchlists: Option<Arc<WatchlistServices>>,
    wallets: Option<Arc<wallets::WalletServices>>,
    intelligence: Option<Arc<intelligence::IntelligenceServices>>,
    waitlist: Option<Arc<dyn WaitlistStore>>,
    limiter: Arc<limits::Limiter>,
}

impl AppState {
    #[must_use]
    pub fn with_watchlists(mut self, watchlists: impl Into<Arc<WatchlistServices>>) -> Self {
        self.watchlists = Some(watchlists.into());
        self
    }

    fn watchlists(&self) -> Result<&WatchlistServices, error::ApiError> {
        self.watchlists
            .as_deref()
            .ok_or(error::ApiError::WatchlistsUnavailable)
    }

    /// Linked wallets need accounts, so they also need `with_services`.
    #[must_use]
    pub fn with_wallets(mut self, wallets: impl Into<Arc<wallets::WalletServices>>) -> Self {
        self.wallets = Some(wallets.into());
        self
    }

    fn wallets(&self) -> Result<&wallets::WalletServices, error::ApiError> {
        self.wallets
            .as_deref()
            .ok_or(error::ApiError::WalletsUnavailable)
    }

    /// Stored news, positioning and statistics, and the sources this deployment reads.
    #[must_use]
    pub fn with_intelligence(
        mut self,
        intelligence: impl Into<Arc<intelligence::IntelligenceServices>>,
    ) -> Self {
        self.intelligence = Some(intelligence.into());
        self
    }

    fn intelligence(&self) -> Result<&intelligence::IntelligenceServices, error::ApiError> {
        self.intelligence
            .as_deref()
            .ok_or(error::ApiError::ContextUnavailable)
    }

    /// The waitlist counts sign-ups per network, so it also needs `with_services`.
    #[must_use]
    pub fn with_waitlist(mut self, waitlist: Arc<dyn WaitlistStore>) -> Self {
        self.waitlist = Some(waitlist);
        self
    }

    fn waitlist(&self) -> Result<&Arc<dyn WaitlistStore>, error::ApiError> {
        self.waitlist
            .as_ref()
            .ok_or(error::ApiError::WaitlistUnavailable)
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

    /// Spends `cost` of an account's allowance for an action with a limit of its own.
    fn spend(
        &self,
        action: limits::Action,
        account: store::AccountId,
        cost: u32,
    ) -> Result<(), error::ApiError> {
        let now = self.services()?.clock.now();
        let subject = limits::Subject::Account(account);
        self.limiter
            .spend(action, &subject, cost, now)
            .map_err(|wait| limits::Limit::from(action).refusal(wait))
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

/// Declares every route once, as its handler, its limit (`limits::Policy`) and an optional layer;
/// the handler's `utoipa::path` holds its path and methods. Expands to `routes`, which serves
/// them from the path and methods alone under their limits, `documented`, which also collects
/// their operations and schemas for the document, and `policies`. The Worker builds only
/// `routes`, so cold starts never build the document.
macro_rules! api {
    ($($module:ident::$handler:ident [$policy:expr] $(.layer($layer:expr))?),* $(,)?) => {
        fn routes(state: &AppState) -> Router<AppState> {
            use utoipa::Path as _;
            use utoipa_axum::PathItemExt as _;
            Router::new()$(.route(
                &utoipa_axum::paste!($module::[<__path_ $handler>]::path()),
                utoipa_axum::paste!($module::[<__path_ $handler>]::methods())
                    .iter()
                    .fold(MethodRouter::new(), |router, method| {
                        router.on(method.to_method_filter(), $module::$handler)
                    })
                    $(.layer($layer))?
                    .route_layer(middleware::from_fn_with_state(
                        (state.clone(), $policy),
                        limits::enforce,
                    )),
            ))*
        }

        fn documented() -> OpenApiRouter<AppState> {
            OpenApiRouter::with_openapi(ApiDoc::openapi())
                $(.routes(routes!($module::$handler)$(.layer($layer))?))*
        }

        /// Each route's path, method and limit, as declared below.
        pub fn policies() -> Vec<(String, HttpMethod, limits::Policy)> {
            use utoipa::Path as _;
            let mut policies = Vec::new();
            $(policies.extend(
                utoipa_axum::paste!($module::[<__path_ $handler>]::methods())
                    .into_iter()
                    .map(|method| (
                        utoipa_axum::paste!($module::[<__path_ $handler>]::path()),
                        method,
                        $policy,
                    )),
            );)*
            policies
        }
    };
}

api!(
    health::liveness[Policy::Exempt("Answers from memory, and monitors must always reach it")],
    health::readiness[ANONYMOUS],
    auth::request_code[AUTH],
    auth::register[AUTH],
    auth::create_session[AUTH],
    auth::create_password_session[AUTH],
    // Hashes once per matching code, and codes are limited per address and client.
    password_reset::reset_password[AUTH],
    auth::current_session[READ],
    auth::delete_session
        [Policy::Exempt("Signing out must always work; an unknown token writes nothing")],
    username::change_username[WRITE],
    account_password::password_status[READ],
    // Sends mail: per network, and the code limits per address apply as at sign in.
    account_password::request_password_code[AUTH],
    // Hashes up to twice; `Exact::ChangePassword` counts each try per account.
    account_password::change_password[WRITE],
    avatar::upload_avatar[WRITE].layer(DefaultBodyLimit::max(avatar::AVATAR_BODY_LIMIT_BYTES)),
    avatar::delete_avatar[WRITE],
    avatar::get_avatar[ASSET],
    portfolio::portfolio_snapshot[EXPENSIVE],
    market::list_instruments[READ],
    market::candles[EXPENSIVE],
    market::stream[STREAM],
    logo::get_logo[ASSET],
    assistant::reply[EXPENSIVE].layer(DefaultBodyLimit::max(assistant::BODY_LIMIT_BYTES)),
    chat::list_rooms[READ],
    chat::create_room[WRITE],
    chat::delete_room[WRITE],
    chat::join_room[WRITE],
    chat::room_messages[READ],
    chat::post_message[POST].layer(DefaultBodyLimit::max(chat::MESSAGE_BODY_LIMIT_BYTES)),
    chat::edit_message[POST].layer(DefaultBodyLimit::max(chat::MESSAGE_BODY_LIMIT_BYTES)),
    chat::delete_message[POST],
    chat::add_reaction[POST],
    chat::remove_reaction[POST],
    chat::start_typing[POST],
    chat::stop_typing[POST],
    chat::room_stream[STREAM],
    room::leave_room[WRITE],
    room::return_to_room[WRITE],
    room::room_people[READ],
    room::room_person[READ],
    room::act_in_room[WRITE],
    room::remove_message[POST],
    room::room_audit[READ],
    platform::list_staff[READ],
    platform::find_person[READ],
    platform::act_on_platform[WRITE],
    platform::platform_audit[READ],
    reports::file_report[WRITE],
    reports::list_reports[READ],
    reports::get_report[READ],
    reports::act_on_report[WRITE],
    reports::room_reports[READ],
    blocks::list_blocks[READ],
    blocks::block[WRITE],
    blocks::unblock[WRITE],
    alerts::list_alerts[READ],
    alerts::create_alert[WRITE],
    alerts::edit_alert[WRITE],
    alerts::restart_alert[WRITE],
    alerts::restart_alerts[WRITE],
    alerts::delete_alert[WRITE],
    alerts::delete_alerts[WRITE],
    alerts::alert_changes[READ],
    notifications::list_notifications[READ],
    notifications::mark_notifications[WRITE],
    notifications::clear_notifications[WRITE],
    notifications::mark_notification[WRITE],
    notifications::delete_notification[WRITE],
    watchlists::get_watchlists[READ],
    watchlists::put_watchlists[WRITE].layer(DefaultBodyLimit::max(watchlists::BODY_LIMIT_BYTES)),
    watchlists::watchlist_stream[STREAM],
    wallets::list_wallets[READ],
    wallets::create_wallet_challenge[WRITE],
    wallets::link_wallet[WRITE],
    wallets::rename_wallet[WRITE],
    wallets::unlink_wallet[WRITE],
    wallets::sync_wallet[EXPENSIVE],
    intelligence::list_articles[READ],
    intelligence::get_article[READ],
    intelligence::overview[READ],
    positioning::positioning[READ],
    positioning::positioning_history[READ],
    statistics::seasonality[READ],
    funding::funding[READ],
    funding::funding_history[READ],
    calendar::calendar[READ],
    calendar::calendar_event_history[READ],
    outlook::outlook[READ],
    waitlist::join_waitlist[ANONYMOUS],
);

pub fn router(state: AppState) -> Router {
    routes(&state)
        .layer(DefaultBodyLimit::max(BODY_LIMIT_BYTES))
        .layer(middleware::from_fn(telemetry::request_context))
        .with_state(state)
}

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Dexera API",
        version = "0.1.0",
        description = "Internal API behind the Dexera web application: sign up and sign in with an email code or a password, profile pictures, portfolio accounting, market data, the contextual assistant, chat rooms between people, alerts on market values, notifications of alerts and chat mentions, and Intelligence: news with what it may mean for markets, futures positioning, funding history, seasonality, volatility, a calendar of scheduled events and an outlook per market. Market data comes from Hyperliquid's public API (or a local mock); the portfolio is read from linked wallets (or a local mock) and assistant replies come from a local mock provider. Wallets can be linked to an account to be read; no trading, transfer or signing is implemented."
    ),
    components(schemas(
        portfolio::PortfolioOutcome,
        avatar::AvatarType,
        intelligence::CategorySet,
        intelligence::MarketSet
    )),
    modifiers(&SessionSecurity),
    tags(
        (name = "infrastructure", description = "Process health and readiness"),
        (name = "waitlist", description = "Addresses of people who asked to hear when Dexera opens"),
        (name = "auth", description = "Sign up, sign in with an email code or a password, and server-side sessions"),
        (name = "account", description = "The signed-in account: username, password and profile picture"),
        (name = "portfolio", description = "Account portfolio and its calculations"),
        (name = "watchlists", description = "Account-owned market lists and batched prices"),
        (name = "wallets", description = "Wallets linked to the account, read-only, by a signed message"),
        (name = "market", description = "Instruments, candle history and live updates"),
        (name = "assistant", description = "Contextual answers that cite their evidence"),
        (name = "chat", description = "Public and private rooms where people chat"),
        (name = "moderation", description = "Roles, leaving and moderating rooms, the platform's staff and the audit log"),
        (name = "alerts", description = "Alerts on market values, evaluated every minute whether or not the app is open, and the check that tells open tabs what changed"),
        (name = "notifications", description = "Alerts that triggered and chat messages that mention the person"),
        (name = "intelligence", description = "News Dexera ingests, classifies and links to markets, futures positioning, funding history, seasonality and volatility it computes, the calendar of scheduled events, and an outlook per market that combines them into a lean with its weighted factors, with their provenance; context, never a trading signal")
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
/// `passwords_enabled`, `limits` they enforce before sending, each alert metric's markets and
/// levels (`alert_metrics`), and the `errors` the web application answers with
/// itself, in the API's wording.
fn client_constants() -> Value {
    json!({
        "passwords_enabled": auth::password::PASSWORDS_ENABLED,
        "limits": {
            "body_bytes": BODY_LIMIT_BYTES,
            "assistant_body_bytes": assistant::BODY_LIMIT_BYTES,
            "assistant_messages": assistant::MAX_MESSAGES,
            "assistant_message_chars": assistant::MAX_MESSAGE_CHARS,
            "portfolio_trades": portfolio::MAX_LISTED,
            "portfolio_search_chars": portfolio::MAX_SEARCH_CHARS,
            "candles": market::MAX_CANDLES,
            "default_candles": market::DEFAULT_CANDLES,
            "watchlists": watchlists::MAX_LISTS,
            "watchlist_markets": watchlists::MAX_MARKETS,
            "watchlist_name_chars": watchlists::MAX_NAME_CHARS,
            "watchlist_body_bytes": watchlists::BODY_LIMIT_BYTES,
            "watchlist_favorites_id": watchlists::FAVORITES_ID,
            "watchlist_favorites_name": watchlists::FAVORITES_NAME,
            "wallets": wallets::MAX_WALLETS,
            "wallet_name_chars": wallets::WalletName::MAX_CHARS,
            "room_message_chars": chat::MAX_MESSAGE_CHARS,
            "room_message_pings": chat::MAX_MARKET_PINGS,
            "room_message_body_bytes": chat::MESSAGE_BODY_LIMIT_BYTES,
            "reason_chars": moderation::Reason::MAX_CHARS,
            "report_note_chars": reports::ReportNote::MAX_CHARS,
            "time_out_minutes": moderation::TimeOutMinutes::MAX,
            "suspension_days": moderation::SuspensionDays::MAX,
            "room_typing_seconds": chat::TYPING_TTL.as_secs(),
            "news_page": intelligence::MAX_PAGE,
            "news_default_page": intelligence::DEFAULT_PAGE,
            "news_retention_days": intelligence::RETENTION.as_secs() / clock::DAY.as_secs(),
            "news_max_confidence": intelligence::impact::MAX_CONFIDENCE,
            // The markets news is matched against, in the order the page lists them.
            "news_markets": intelligence::lexicon::tracked_instruments(),
            "outlook_max_confidence": intelligence::outlook::MAX_CONFIDENCE,
            "outlook_lean_score": intelligence::outlook::LEAN_SCORE,
            "outlook_max_weight": intelligence::ImpactStrength::MAX_WEIGHT,
            "positioning_history_weeks": intelligence::positioning::HISTORY_WEEKS,
            "positioning_crowded_percentile": intelligence::positioning::CROWDED,
            "funding_kept_days": intelligence::funding::KEPT_DAYS,
            "funding_windows_days": intelligence::funding::WINDOWS,
            "funding_crowded_percentile": intelligence::funding::CROWDED_PERCENTILE,
            "calendar_max_days": intelligence::calendar::MAX_SPAN.as_secs() / clock::DAY.as_secs(),
            "calendar_max_events": intelligence::calendar::MAX_EVENTS,
            "alerts": alerts::MAX_ALERTS,
            "alert_message_chars": alerts::MAX_MESSAGE_CHARS,
            "alert_expiry_days": alerts::MAX_EXPIRY.as_secs() / clock::DAY.as_secs(),
            "alert_refire_seconds": alerts::REFIRE_INTERVAL.as_secs(),
            "alert_check_seconds": alerts::VISIBLE_CHECK.as_secs(),
            "alert_hidden_check_seconds": alerts::HIDDEN_CHECK.as_secs(),
            "funding_interval_seconds": market::FUNDING_INTERVAL.as_secs(),
            "avatar_bytes": avatar::MAX_AVATAR_BYTES,
            "avatar_body_bytes": avatar::AVATAR_BODY_LIMIT_BYTES,
            "password_min_chars": auth::password::AccountPassword::MIN_CHARS,
            "password_max_chars": auth::password::AccountPassword::MAX_CHARS,
            "room_name_min_chars": chat::ROOM_NAME_CHARS.start(),
            "room_name_max_chars": chat::ROOM_NAME_CHARS.end(),
            "room_password_min_chars": auth::credentials::RoomPassword::MIN_CHARS,
            "room_password_max_chars": auth::credentials::RoomPassword::MAX_CHARS,
        },
        // Where each alert metric can be watched and the levels it takes.
        "alert_metrics": alerts::AlertMetric::client_rules(),
        // Every rate limit by name: its words, and allowances of so many in so many seconds.
        "rate_limits": limits::client_table(),
        "errors": error::ApiError::shared(),
    })
}

/// Adds to each operation the name of its limit, and the 429 that limit answers with.
fn document_limits(document: &mut utoipa::openapi::OpenApi) {
    for (path, method, policy) in policies() {
        let Some(item) = document.paths.paths.get_mut(&path) else {
            continue;
        };
        let operation = match method {
            HttpMethod::Get => &mut item.get,
            HttpMethod::Post => &mut item.post,
            HttpMethod::Put => &mut item.put,
            HttpMethod::Patch => &mut item.patch,
            HttpMethod::Delete => &mut item.delete,
            _ => continue,
        };
        let Some(operation) = operation else { continue };
        operation.extensions = Some(
            Extensions::builder()
                .add("x-dexera-limit", policy.name())
                .build(),
        );
        if matches!(policy, Policy::Limited(_)) {
            operation
                .responses
                .responses
                .entry("429".to_owned())
                .or_insert_with(|| {
                    ResponseBuilder::new()
                        .description("Too many requests; retry after `retry_after_seconds`")
                        .content(
                            "application/json",
                            ContentBuilder::new()
                                .schema(Some(Ref::from_schema_name("ErrorResponse")))
                                .build(),
                        )
                        .build()
                        .into()
                });
        }
    }
}

/// The unions a request holds. Serde refuses fields their variants do not name, which utoipa states
/// of structs alone.
const CLOSED: [&str; 3] = [
    "PlatformActionRequest",
    "ReportSubject",
    "RoomActionRequest",
];

/// States that every variant of the `CLOSED` unions takes the fields it names and no other.
fn close_unions(document: &mut utoipa::openapi::OpenApi) {
    use utoipa::openapi::{RefOr, Schema, schema::AdditionalProperties};

    let Some(components) = &mut document.components else {
        return;
    };
    for name in CLOSED {
        let Some(RefOr::T(Schema::OneOf(union))) = components.schemas.get_mut(name) else {
            continue;
        };
        for variant in &mut union.items {
            if let RefOr::T(Schema::Object(object)) = variant {
                object.additional_properties =
                    Some(Box::new(AdditionalProperties::FreeForm(false)));
            }
        }
    }
}

pub fn openapi() -> utoipa::openapi::OpenApi {
    let (_, mut document) = documented().split_for_parts();
    // Utoipa derives an empty license from Cargo; licensing has not been chosen yet.
    document.info.license = None;
    document_limits(&mut document);
    close_unions(&mut document);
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
