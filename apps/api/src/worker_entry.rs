//! Cloudflare Worker adapters: D1 storage (auth, chat, alerts and notifications, and stored
//! market data in its own database), R2 picture storage, Resend delivery, Hyperliquid, timers,
//! provider selection and the fetch/scheduled events.

use std::{cell::OnceCell, cmp::Reverse, future::Future, sync::Arc, time::Duration};

use async_trait::async_trait;
use futures_util::future::{BoxFuture, Either, FutureExt, select};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use tower_service::Service;
use worker::{
    Bucket, Context, D1Database, D1PreparedStatement, D1Result, Delay, Env, Fetch, Headers,
    HttpMetadata, HttpRequest, Method, Request, RequestInit, RequestRedirect, ScheduleContext,
    ScheduledEvent, event,
    send::{IntoSendFuture, SendWrapper},
    wasm_bindgen::JsValue,
};

use crate::{
    AppState, Services,
    alerts::{
        self, AlertCondition, AlertFrequency, AlertMetric, AlertServices, AlertSide, AlertStatus,
        store::{AlertDefinition, AlertRecord, AlertStore, Restart, Watched},
    },
    auth::{
        self,
        credentials::{
            ClientDigest, CodeDigest, EmailAddress, RoomPasswordDigest, TokenDigest, Username,
        },
        password::{PASSWORDS_ENABLED, PasswordHash},
    },
    avatar::{image::AvatarImage, store::PictureStore},
    chat::{
        self, AuthorName, ChatServices, ChatSimulation, Mentions, Reaction, RoomName, author_name,
        store::{
            AttemptsOf, ChatStore, CreatedRoom, MessageChange, MessageRange, MessageRecord,
            NewMessage, NewRoom, ReactionCount, ReplyRecord, RoomActivity, RoomRecord, StoredRoom,
            Typist, WindowLimit,
        },
    },
    clock::{Clock, SystemClock, Timer, Timestamp},
    config::{
        self, Config, ConfigError, DATABASE_BINDING, EmailDelivery, MARKET_DATABASE_BINDING,
        MarketProvider, PICTURES_BINDING, Provider, Providers, Setting,
    },
    limits::Quota,
    mail::{Email, LogMailer, MailError, Mailer, resend_payload},
    market::{
        Candle, Instrument, InstrumentId, InstrumentKind, Interval, MarketData, ProviderError,
        history::{
            self, DueCopy, HistoryMode, MarketState, MarketStore, StoredInstrument, SyncRecord,
        },
        hyperliquid::{self, HyperliquidMarket},
        logo::{LOGO_CONTENT_TYPE, MAX_LOGO_BYTES},
    },
    mock::{
        assistant::MockAssistant,
        chat::{
            Event, MockChat, PictureSource, SeedPerson, SeedRoom, Seeded, SimulationStore, Target,
        },
        market::MockMarket,
        prices::DemoPrices,
    },
    notifications::{
        self,
        store::{
            AlertCause, AlertNotice, MentionNotice, Notice, NotificationKind, NotificationPage,
            NotificationRecord, NotificationStore, Notifications, UnreadCounts,
        },
    },
    router, sql,
    store::{
        AccountId, AccountRecord, ActiveCode, AlertId, AlertVersion, Attempt, AuthStore, AvatarId,
        CatalogVersion, CodeActivity, CodeId, CodeLimits, Login, MessageId, NewAccount,
        NewEmailCode, NewSession, NotificationId, Registered, RequestWindow, Revision, RoomId,
        SessionRecord, StoreError, StoreResult,
    },
    telemetry,
    watchlists::{WatchlistStore, Watchlists},
};

const RESEND_URL: &str = "https://api.resend.com/emails";
/// Hyperliquid's info endpoint answers in well under a second; a stuck read fails the request
/// rather than holding it.
const HYPERLIQUID_TIMEOUT: Duration = Duration::from_secs(8);
/// Pings an idle Hyperliquid WebSocket well inside the 60 seconds after which the server
/// closes a connection it has sent nothing on.
const HYPERLIQUID_PING: Duration = Duration::from_secs(30);
const RESEND_TIMEOUT: Duration = Duration::from_secs(8);
/// Simulated people's pictures are small; a slow one is tried again later.
const PICTURE_TIMEOUT: Duration = Duration::from_millis(1_500);

#[event(fetch)]
async fn fetch(
    request: HttpRequest,
    env: Env,
    _context: Context,
) -> worker::Result<axum::http::Response<axum::body::Body>> {
    telemetry::init_worker();
    Ok(app(&env).call(request).await?)
}

/// The ingester's schedule in `wrangler.jsonc`; the other schedule is the daily cleanup.
const MARKET_SYNC_CRON: &str = "* * * * *";

#[event(scheduled)]
async fn scheduled(event: ScheduledEvent, env: Env, _context: ScheduleContext) {
    telemetry::init_worker();
    if event.cron() == MARKET_SYNC_CRON {
        if let Some(market) = stored_hyperliquid(&env) {
            // An invalid setting falls back to the mode that fits every plan.
            let mode = config::market_history(|setting| setting_value(&env, setting))
                .unwrap_or_else(|error| {
                    tracing::error!(%error, "market_history_invalid");
                    HistoryMode::Lean
                });
            let report = market.sync(mode).await;
            if !report.delisted.is_empty()
                && let Some(alerts) = alert_services(&env)
                && alerts::notify_delisted(&*alerts.store, &report.delisted, SystemClock.now())
                    .await
                    .is_err()
            {
                tracing::error!("alert_delisting_notice_failed");
            }
        }
        return;
    }
    if let Some(store) = market_store(&env) {
        match history::expire(&*store, SystemClock.now()).await {
            Ok(()) => tracing::info!("expired_market_candles_deleted"),
            Err(_) => tracing::error!("market_candle_cleanup_failed"),
        }
    }
    match services(&env) {
        Ok(services) => {
            match auth::delete_stale(&services).await {
                Ok(()) => tracing::info!("stale_auth_rows_deleted"),
                Err(_) => tracing::error!("stale_auth_cleanup_failed"),
            }
            if let Some(chat) = chat_services(&env) {
                match chat::delete_stale(&chat, services.clock.now()).await {
                    Ok(()) => tracing::info!("stale_chat_rows_deleted"),
                    Err(_) => tracing::error!("stale_chat_cleanup_failed"),
                }
            }
            if let Some(store) = notification_store(&env) {
                match notifications::delete_stale(&store, services.clock.now()).await {
                    Ok(()) => tracing::info!("stale_notifications_deleted"),
                    Err(_) => tracing::error!("stale_notification_cleanup_failed"),
                }
            }
        }
        Err(error) => tracing::error!(reason = %error, "api_unconfigured"),
    }
}

/// Stored market data, in its own D1 database. Without the binding, market data is read from
/// the provider alone.
fn market_store(env: &Env) -> Option<Arc<dyn MarketStore>> {
    match env.d1(MARKET_DATABASE_BINDING) {
        Ok(database) => Some(Arc::new(D1Store(SendWrapper(database)))),
        Err(_) => {
            tracing::error!(
                binding = MARKET_DATABASE_BINDING,
                "market_store_unconfigured"
            );
            None
        }
    }
}

/// Hyperliquid over the stored market data, when it is the configured provider and the store is
/// bound: what the ingester needs.
fn stored_hyperliquid(env: &Env) -> Option<HyperliquidMarket> {
    let providers = Providers::from_settings(|setting| setting_value(env, setting));
    if !matches!(providers.market, Ok(Some(MarketProvider::Hyperliquid))) {
        return None;
    }
    Some(hyperliquid_market(
        env,
        Arc::new(SystemClock),
        Arc::new(WorkerTimer),
    ))
}

fn hyperliquid_market(
    env: &Env,
    clock: Arc<dyn Clock>,
    timer: Arc<dyn Timer>,
) -> HyperliquidMarket {
    let market = HyperliquidMarket::new(Arc::new(WorkerHyperliquid), clock, timer);
    match market_store(env) {
        Some(store) => market.with_store(store),
        None => market,
    }
}

/// Chat over the same D1 database as auth, paced by Worker timers.
fn chat_services(env: &Env) -> Option<ChatServices> {
    let database = env.d1(DATABASE_BINDING).ok()?;
    Some(ChatServices {
        store: Arc::new(D1Store(SendWrapper(database))),
        timer: Arc::new(WorkerTimer),
        simulation: None,
    })
}

/// Alerts over the same D1 database as auth, paced by Worker timers.
fn alert_services(env: &Env) -> Option<AlertServices> {
    let database = env.d1(DATABASE_BINDING).ok()?;
    Some(AlertServices {
        store: Arc::new(D1Store(SendWrapper(database))),
        timer: Arc::new(WorkerTimer),
    })
}

/// The notifications alerts and chat write, over the same D1 database.
fn notification_store(env: &Env) -> Option<Arc<dyn NotificationStore>> {
    let database = env.d1(DATABASE_BINDING).ok()?;
    Some(Arc::new(D1Store(SendWrapper(database))))
}

/// The chat simulation over the same D1 database, writing pictures to R2 and quoting `prices`.
/// Local only, as `Providers` checks.
fn chat_simulation(
    env: &Env,
    services: &Services,
    pictures: Option<Arc<dyn PictureStore>>,
    prices: Arc<DemoPrices>,
) -> Option<Arc<dyn ChatSimulation>> {
    let store = Arc::new(D1Store(SendWrapper(env.d1(DATABASE_BINDING).ok()?)));
    Some(Arc::new(MockChat::new(
        store.clone(),
        store,
        services.store.clone(),
        pictures,
        Arc::new(WebPictures),
        prices,
    )))
}

thread_local! {
    /// Settings and bindings are fixed for a deployment version, and changing a secret or
    /// variable starts a new version in new isolates, so each isolate builds its state once.
    static SERVICES: OnceCell<Result<Arc<Services>, ConfigError>> = const { OnceCell::new() };
    static APP: OnceCell<axum::Router> = const { OnceCell::new() };
}

fn services(env: &Env) -> Result<Arc<Services>, ConfigError> {
    SERVICES.with(|cell| {
        cell.get_or_init(|| services_from(env).map(Arc::new))
            .clone()
    })
}

/// The router over auth services and each configured provider. A domain that fails to
/// configure is logged once (naming the setting, never its value) and answers 503.
fn app(env: &Env) -> axum::Router {
    APP.with(|cell| cell.get_or_init(|| router(state_from(env))).clone())
}

fn state_from(env: &Env) -> AppState {
    let providers = Providers::from_settings(|setting| setting_value(env, setting));
    let clock: Arc<dyn Clock> = Arc::new(SystemClock);
    let timer: Arc<dyn Timer> = Arc::new(WorkerTimer);
    let market: Option<Arc<dyn MarketData>> = match providers.market {
        Ok(Some(MarketProvider::Hyperliquid)) => Some(Arc::new(hyperliquid_market(
            env,
            clock.clone(),
            timer.clone(),
        ))),
        Ok(Some(MarketProvider::Mock)) => {
            Some(Arc::new(MockMarket::new(clock.clone(), timer.clone())))
        }
        Ok(None) => None,
        Err(error) => {
            tracing::error!(reason = %error, "market_data_unconfigured");
            None
        }
    };
    // The simulations' prices, read once per isolate for both of them.
    let prices = Arc::new(DemoPrices::new(market.clone()));
    let mut state = match services(env) {
        // Chat, alerts, notifications and pictures need accounts, so they are configured with
        // auth.
        Ok(services) => {
            let pictures: Option<Arc<dyn PictureStore>> = match env.bucket(PICTURES_BINDING) {
                Ok(bucket) => Some(Arc::new(R2Pictures(SendWrapper(bucket)))),
                Err(_) => {
                    tracing::error!(binding = PICTURES_BINDING, "pictures_unconfigured");
                    None
                }
            };
            let simulation = match providers.chat_simulation {
                Ok(Some(Provider::Mock)) => {
                    chat_simulation(env, &services, pictures.clone(), prices.clone())
                }
                Ok(None) => None,
                Err(error) => {
                    tracing::error!(reason = %error, "chat_simulation_unconfigured");
                    None
                }
            };
            let mut state = AppState::ready(services);
            if let Some(mut chat) = chat_services(env) {
                chat.simulation = simulation;
                state = state.with_chat(chat);
            }
            if let Some(alerts) = alert_services(env) {
                state = state.with_alerts(alerts);
            }
            if let Some(store) = notification_store(env) {
                state = state.with_notifications(store);
            }
            if let Ok(database) = env.d1(DATABASE_BINDING) {
                state = state.with_watchlists(Arc::new(D1Store(SendWrapper(database))));
            }
            if let Some(pictures) = pictures {
                state = state.with_pictures(pictures);
            }
            state
        }
        Err(error) => {
            tracing::error!(reason = %error, "api_unconfigured");
            AppState::unconfigured()
        }
    };
    let portfolio = match providers.portfolio {
        Ok(Some(Provider::Mock)) => Some(Arc::new(crate::portfolio::PortfolioServices {
            data: Arc::new(crate::mock::portfolio::MockPortfolio::new(prices)),
            timer: timer.clone(),
        })),
        Ok(None) => None,
        Err(error) => {
            tracing::error!(reason = %error, "portfolio_unconfigured");
            None
        }
    };
    if let Some(portfolio) = &portfolio {
        state = state.with_portfolio(portfolio.clone());
    }
    match (providers.assistant, &market) {
        (Ok(Some(Provider::Mock)), Some(market)) => {
            state = state.with_assistant(Arc::new(
                MockAssistant::new(market.clone(), clock, timer).with_portfolio(portfolio),
            ));
        }
        (Err(error), _) => tracing::error!(reason = %error, "assistant_unconfigured"),
        // Unset; `Providers` already refused an assistant without market data.
        (Ok(_), _) => {}
    }
    if let Some(market) = market {
        state = state.with_market(market);
    }
    state
}

fn setting_value(env: &Env, setting: Setting) -> Option<String> {
    let value = if setting.is_secret() {
        env.secret(setting.name())
    } else {
        env.var(setting.name())
    };
    value.ok().map(|value| value.to_string())
}

/// Sleeps with the Workers runtime's `setTimeout`. Waiting uses no CPU time.
struct WorkerTimer;

impl Timer for WorkerTimer {
    fn sleep(&self, duration: Duration) -> BoxFuture<'static, ()> {
        Delay::from(duration).into_send().boxed()
    }
}

fn services_from(env: &Env) -> Result<Services, ConfigError> {
    let config = Config::from_settings(|setting| setting_value(env, setting))?;
    let database = env
        .d1(DATABASE_BINDING)
        .map_err(|_| ConfigError::Binding(DATABASE_BINDING))?;
    let mailer: Arc<dyn Mailer> = match config.delivery {
        EmailDelivery::Resend { api_key, from } => Arc::new(ResendMailer { api_key, from }),
        EmailDelivery::Log => Arc::new(LogMailer),
    };
    Ok(Services {
        store: Arc::new(D1Store(SendWrapper(database))),
        mailer,
        clock: Arc::new(SystemClock),
        secret: config.secret,
        passwords: PASSWORDS_ENABLED,
    })
}

/// Reaches Hyperliquid with `fetch` and an outbound WebSocket.
struct WorkerHyperliquid;

#[async_trait]
impl hyperliquid::Transport for WorkerHyperliquid {
    async fn info(&self, request: serde_json::Value) -> Result<serde_json::Value, ProviderError> {
        let read = async move {
            let headers = Headers::new();
            headers.set("Content-Type", "application/json")?;
            headers.set("User-Agent", "dexera-api")?;
            let mut init = RequestInit::new();
            init.with_method(Method::Post)
                .with_headers(headers)
                .with_body(Some(JsValue::from_str(&request.to_string())));
            let request = Request::new_with_init(hyperliquid::INFO_URL, &init)?;
            let mut response = Fetch::Request(request).send().await?;
            let status = response.status_code();
            if !(200..300).contains(&status) {
                return Ok(Err(status));
            }
            Ok::<_, worker::Error>(Ok(response.json::<serde_json::Value>().await?))
        };
        let outcome = async {
            let read = std::pin::pin!(read);
            let timeout = std::pin::pin!(Delay::from(HYPERLIQUID_TIMEOUT));
            match select(read, timeout).await {
                Either::Left((result, _)) => Some(result),
                Either::Right(_) => None,
            }
        }
        .into_send()
        .await;
        match outcome {
            Some(Ok(Ok(reply))) => Ok(reply),
            Some(Ok(Err(status))) => {
                tracing::error!(status, "hyperliquid_rejected");
                Err(ProviderError)
            }
            Some(Err(_)) => {
                tracing::error!("hyperliquid_unreachable");
                Err(ProviderError)
            }
            None => {
                tracing::error!("hyperliquid_timeout");
                Err(ProviderError)
            }
        }
    }

    async fn icon(&self, name: &str) -> Result<Option<Vec<u8>>, ProviderError> {
        let url = format!("{}{name}.svg", hyperliquid::ICONS_URL);
        let read = async move {
            let headers = Headers::new();
            headers.set("Accept", LOGO_CONTENT_TYPE)?;
            headers.set("User-Agent", "dexera-api")?;
            let mut init = RequestInit::new();
            init.with_headers(headers)
                .with_redirect(RequestRedirect::Manual);
            let request = Request::new_with_init(&url, &init)?;
            let mut response = Fetch::Request(request).send().await?;
            match response.status_code() {
                200 => {}
                403 | 404 => return Ok(Ok(None)),
                status => return Ok(Err(status)),
            }
            // A missing icon is answered with the app's page.
            let is_svg = response
                .headers()
                .get("Content-Type")?
                .is_some_and(|value| value.starts_with(LOGO_CONTENT_TYPE));
            let too_large = response
                .headers()
                .get("Content-Length")?
                .and_then(|length| length.parse::<usize>().ok())
                .is_some_and(|length| length > MAX_LOGO_BYTES);
            if !is_svg || too_large {
                return Ok(Ok(None));
            }
            let mut svg = Vec::new();
            let mut chunks = response.stream()?;
            while let Some(chunk) = futures_util::StreamExt::next(&mut chunks).await {
                svg.extend(chunk?);
                if svg.len() > MAX_LOGO_BYTES {
                    return Ok(Ok(None));
                }
            }
            Ok::<_, worker::Error>(Ok(Some(svg)))
        };
        let outcome = async {
            let read = std::pin::pin!(read);
            let timeout = std::pin::pin!(Delay::from(HYPERLIQUID_TIMEOUT));
            match select(read, timeout).await {
                Either::Left((result, _)) => Some(result),
                Either::Right(_) => None,
            }
        }
        .into_send()
        .await;
        match outcome {
            Some(Ok(Ok(icon))) => Ok(icon),
            Some(Ok(Err(status))) => {
                tracing::error!(status, "hyperliquid_icon_rejected");
                Err(ProviderError)
            }
            Some(Err(_)) => {
                tracing::error!("hyperliquid_icon_unreachable");
                Err(ProviderError)
            }
            None => {
                tracing::error!("hyperliquid_icon_timeout");
                Err(ProviderError)
            }
        }
    }

    fn subscribe(
        &self,
        subscriptions: Vec<serde_json::Value>,
    ) -> futures_util::stream::BoxStream<'static, Result<String, ProviderError>> {
        let (sender, receiver) = futures_channel::mpsc::unbounded();
        worker::wasm_bindgen_futures::spawn_local(relay_hyperliquid(subscriptions, sender));
        futures_util::StreamExt::boxed(receiver)
    }
}

/// Owns one Hyperliquid WebSocket for the request that opened it: subscribes, forwards each
/// text message to `sender` and pings while it is quiet. Closes the socket once the receiver
/// is dropped, and ends the receiver with an error when the socket fails or closes.
async fn relay_hyperliquid(
    subscriptions: Vec<serde_json::Value>,
    sender: futures_channel::mpsc::UnboundedSender<Result<String, ProviderError>>,
) {
    use futures_util::StreamExt;
    use worker::{WebSocket, WebsocketEvent};

    let open = async {
        let socket = WebSocket::connect(hyperliquid::WEBSOCKET_URL.parse()?).await?;
        socket.accept()?;
        for subscription in subscriptions {
            socket.send_with_str(
                serde_json::json!({ "method": "subscribe", "subscription": subscription })
                    .to_string(),
            )?;
        }
        Ok::<_, worker::Error>(socket)
    };
    let socket = match open.await {
        Ok(socket) => socket,
        Err(_) => {
            tracing::error!("hyperliquid_socket_unavailable");
            let _ = sender.unbounded_send(Err(ProviderError));
            return;
        }
    };
    let Ok(mut events) = socket.events() else {
        tracing::error!("hyperliquid_socket_unavailable");
        let _ = sender.unbounded_send(Err(ProviderError));
        let _ = socket.close(Some(1011), Some("unavailable"));
        return;
    };
    loop {
        let event = {
            let next = std::pin::pin!(events.next());
            let ping = std::pin::pin!(Delay::from(HYPERLIQUID_PING));
            match select(next, ping).await {
                Either::Left((event, _)) => Some(event),
                Either::Right(_) => None,
            }
        };
        let failed = match event {
            Some(Some(Ok(WebsocketEvent::Message(message)))) => match message.text() {
                Some(text) => {
                    if sender.unbounded_send(Ok(text)).is_err() {
                        break;
                    }
                    false
                }
                None => false,
            },
            Some(Some(Ok(WebsocketEvent::Close(_))) | None) => {
                tracing::error!("hyperliquid_socket_closed");
                true
            }
            Some(Some(Err(_))) => {
                tracing::error!("hyperliquid_socket_failed");
                true
            }
            None => sender.is_closed() || socket.send_with_str(hyperliquid::PING).is_err(),
        };
        if failed {
            let _ = sender.unbounded_send(Err(ProviderError));
            break;
        }
    }
    drop(events);
    let _ = socket.close(Some(1000), Some("done"));
}

struct ResendMailer {
    api_key: String,
    from: String,
}

#[async_trait]
impl Mailer for ResendMailer {
    async fn send(&self, email: &Email) -> Result<(), MailError> {
        let request = async {
            let headers = Headers::new();
            headers.set("Authorization", &format!("Bearer {}", self.api_key))?;
            headers.set("Content-Type", "application/json")?;
            headers.set("Idempotency-Key", &email.idempotency_key)?;
            headers.set("User-Agent", "dexera-api")?;
            let body = resend_payload(email, &self.from).to_string();
            let mut init = RequestInit::new();
            init.with_method(Method::Post)
                .with_headers(headers)
                .with_body(Some(JsValue::from_str(&body)));
            let request = Request::new_with_init(RESEND_URL, &init)?;
            let response = Fetch::Request(request).send().await?;
            Ok::<u16, worker::Error>(response.status_code())
        };
        let outcome = async {
            let request = std::pin::pin!(request);
            let timeout = std::pin::pin!(Delay::from(RESEND_TIMEOUT));
            match select(request, timeout).await {
                Either::Left((result, _)) => Some(result),
                Either::Right(_) => None,
            }
        }
        .into_send()
        .await;
        match outcome {
            Some(Ok(status)) if (200..300).contains(&status) => Ok(()),
            Some(Ok(status)) => {
                tracing::error!(status, "resend_rejected");
                Err(MailError)
            }
            Some(Err(_)) => {
                tracing::error!("resend_unreachable");
                Err(MailError)
            }
            None => {
                tracing::error!("resend_timeout");
                Err(MailError)
            }
        }
    }
}

/// D1 adapter. Values are bound as parameters; times are Unix milliseconds stored as numbers.
struct D1Store(SendWrapper<D1Database>);

#[derive(Deserialize)]
struct WatchlistsRow {
    revision: u32,
    lists: String,
}

#[async_trait]
impl WatchlistStore for D1Store {
    async fn load(&self, owner: AccountId) -> StoreResult<Watchlists> {
        let rows: Vec<WatchlistsRow> = self
            .all(
                "watchlists_load",
                "SELECT revision, lists FROM watchlists WHERE owner_id = ?1",
                vec![text(&owner.to_string())],
            )
            .await?;
        let Some(row) = rows.into_iter().next() else {
            return Ok(Watchlists::default());
        };
        let doc = Watchlists {
            revision: row.revision,
            lists: serde_json::from_str(&row.lists).map_err(|_| StoreError)?,
        };
        if !doc.valid() {
            return Err(StoreError);
        }
        Ok(doc)
    }

    async fn replace(
        &self,
        owner: AccountId,
        expected: u32,
        next: &Watchlists,
    ) -> StoreResult<bool> {
        let lists = serde_json::to_string(&next.lists).map_err(|_| StoreError)?;
        let sql = if expected == 0 {
            "INSERT INTO watchlists (owner_id, revision, lists) VALUES (?1, ?2, ?3) ON CONFLICT(owner_id) DO NOTHING"
        } else {
            "UPDATE watchlists SET revision = ?2, lists = ?3 WHERE owner_id = ?1 AND revision = ?4"
        };
        let mut values = vec![
            text(&owner.to_string()),
            JsValue::from(next.revision),
            text(&lists),
        ];
        if expected != 0 {
            values.push(JsValue::from(expected));
        }
        Ok(self.changes("watchlists_replace", sql, values).await? == 1)
    }
}

fn text(value: &str) -> JsValue {
    JsValue::from_str(value)
}

fn optional_text(value: Option<&str>) -> JsValue {
    value.map_or(JsValue::NULL, text)
}

fn time(value: Timestamp) -> JsValue {
    // Millisecond timestamps stay far below 2^53, so the conversion is exact.
    JsValue::from_f64(value.unix_ms() as f64)
}

fn failed(operation: &'static str) -> impl Fn(worker::Error) -> StoreError {
    move |_| {
        tracing::error!(operation, "d1_failed");
        StoreError
    }
}

impl D1Store {
    /// Runs a statement and returns the number of changed rows. D1 futures are not `Send`;
    /// Workers are single threaded, so the wrapper is sound.
    fn changes<'a>(
        &'a self,
        operation: &'static str,
        sql: &'static str,
        values: Vec<JsValue>,
    ) -> impl Future<Output = StoreResult<usize>> + Send + 'a {
        async move {
            let result = self
                .0
                .prepare(sql)
                .bind(&values)
                .map_err(failed(operation))?
                .run()
                .await
                .map_err(failed(operation))?;
            Ok(result
                .meta()
                .map_err(failed(operation))?
                .and_then(|meta| meta.changes)
                .unwrap_or(0))
        }
        .into_send()
    }

    /// Runs a statement that changes `owner`'s alerts and moves their version on, as one
    /// transaction, and returns the number of rows the statement changed.
    async fn change_alerts(
        &self,
        owner: AccountId,
        operation: &'static str,
        sql: &'static str,
        values: Vec<JsValue>,
    ) -> StoreResult<usize> {
        let results = self
            .batch(
                operation,
                vec![
                    (sql, values),
                    (MOVE_ALERT_VERSION, vec![text(&owner.to_string())]),
                ],
            )
            .await?;
        Self::changed(&results, 0, operation)
    }

    /// Runs a query and returns every row.
    fn all<'a, T: DeserializeOwned + 'a>(
        &'a self,
        operation: &'static str,
        sql: &'static str,
        values: Vec<JsValue>,
    ) -> impl Future<Output = StoreResult<Vec<T>>> + Send + 'a {
        async move {
            self.0
                .prepare(sql)
                .bind(&values)
                .map_err(failed(operation))?
                .all()
                .await
                .map_err(failed(operation))?
                .results::<T>()
                .map_err(failed(operation))
        }
        .into_send()
    }

    /// Runs statements in order as one transaction and returns each one's result.
    fn batch<'a>(
        &'a self,
        operation: &'static str,
        statements: Vec<(&'static str, Vec<JsValue>)>,
    ) -> impl Future<Output = StoreResult<Vec<D1Result>>> + Send + 'a {
        async move {
            let prepared = statements
                .into_iter()
                .map(|(sql, values)| self.0.prepare(sql).bind(&values))
                .collect::<Result<Vec<D1PreparedStatement>, _>>()
                .map_err(failed(operation))?;
            self.0.batch(prepared).await.map_err(failed(operation))
        }
        .into_send()
    }

    /// The number of rows the batch's statement at `index` changed.
    fn changed(results: &[D1Result], index: usize, operation: &'static str) -> StoreResult<usize> {
        Ok(results
            .get(index)
            .ok_or(StoreError)?
            .meta()
            .map_err(failed(operation))?
            .and_then(|meta| meta.changes)
            .unwrap_or(0))
    }

    /// Runs a query and returns its first row.
    fn first<'a, T: DeserializeOwned + 'a>(
        &'a self,
        operation: &'static str,
        sql: &'static str,
        values: Vec<JsValue>,
    ) -> impl Future<Output = StoreResult<Option<T>>> + Send + 'a {
        async move {
            self.0
                .prepare(sql)
                .bind(&values)
                .map_err(failed(operation))?
                .first::<T>(None)
                .await
                .map_err(failed(operation))
        }
        .into_send()
    }
}

#[derive(Deserialize)]
struct PingRow {
    #[serde(rename = "ok")]
    _ok: i64,
}

#[derive(Deserialize)]
struct ActivityRow {
    email_count: Option<u32>,
    oldest_email: Option<i64>,
    latest_email: Option<i64>,
    client_count: Option<u32>,
    oldest_client: Option<i64>,
    latest_client: Option<i64>,
}

fn window(count: Option<u32>, oldest: Option<i64>, latest: Option<i64>) -> RequestWindow {
    RequestWindow {
        count: count.unwrap_or(0),
        oldest: oldest.map(Timestamp::from_unix_ms),
        latest: latest.map(Timestamp::from_unix_ms),
    }
}

#[derive(Deserialize)]
struct CodeRow {
    id: String,
    code_digest: String,
    expires_at: i64,
    consumed_at: Option<i64>,
}

#[derive(Deserialize)]
struct AccountRow {
    id: String,
    email: String,
    username: Option<String>,
    avatar_id: Option<String>,
}

impl AccountRow {
    fn into_record(self) -> StoreResult<AccountRecord> {
        Ok(AccountRecord {
            id: AccountId::from_stored(&self.id)?,
            email: EmailAddress::from_stored(self.email),
            username: self.username.map(Username::from_stored),
            avatar: self
                .avatar_id
                .map(|id| AvatarId::from_stored(&id))
                .transpose()?,
        })
    }
}

/// Columns of an account as `AccountRow` reads them.
macro_rules! account_columns {
    () => {
        "accounts.id AS id, accounts.email AS email, accounts.username AS username, \
         accounts.avatar_id AS avatar_id"
    };
}

#[derive(Deserialize)]
struct CredentialsRow {
    #[serde(flatten)]
    account: AccountRow,
    password_hash: Option<String>,
}

#[derive(Deserialize)]
struct AvatarRow {
    avatar_id: Option<String>,
}

#[derive(Deserialize)]
struct SessionRow {
    #[serde(flatten)]
    account: AccountRow,
    expires_at: i64,
}

#[async_trait]
impl AuthStore for D1Store {
    async fn ping(&self) -> StoreResult<()> {
        // Preparing against a migrated table proves the schema; the query reads at most one row.
        self.first::<PingRow>(
            "ping",
            "SELECT EXISTS (SELECT 1 FROM accounts LIMIT 1) AS ok",
            Vec::new(),
        )
        .await?
        .map(drop)
        .ok_or(StoreError)
    }

    async fn code_activity(
        &self,
        email: &EmailAddress,
        client: Option<&ClientDigest>,
        since: Timestamp,
    ) -> StoreResult<CodeActivity> {
        let row: Option<ActivityRow> = self
            .first(
                "code_activity",
                "SELECT \
                   SUM(CASE WHEN email = ?1 THEN 1 ELSE 0 END) AS email_count, \
                   MIN(CASE WHEN email = ?1 THEN created_at END) AS oldest_email, \
                   MAX(CASE WHEN email = ?1 THEN created_at END) AS latest_email, \
                   SUM(CASE WHEN client_digest = ?2 THEN 1 ELSE 0 END) AS client_count, \
                   MIN(CASE WHEN client_digest = ?2 THEN created_at END) AS oldest_client, \
                   MAX(CASE WHEN client_digest = ?2 THEN created_at END) AS latest_client \
                 FROM email_codes \
                 WHERE created_at >= ?3 AND (email = ?1 OR client_digest = ?2)",
                vec![
                    text(email.as_str()),
                    optional_text(client.map(ClientDigest::as_str)),
                    time(since),
                ],
            )
            .await?;
        Ok(row.map_or_else(CodeActivity::default, |row| CodeActivity {
            email: window(row.email_count, row.oldest_email, row.latest_email),
            client: window(row.client_count, row.oldest_client, row.latest_client),
        }))
    }

    async fn insert_code_within(
        &self,
        code: &NewEmailCode,
        limits: &CodeLimits,
    ) -> StoreResult<bool> {
        // One statement, so the limit checks and the insert are atomic in D1.
        self.changes(
            "insert_code",
            "INSERT INTO email_codes \
               (id, email, code_digest, client_digest, created_at, expires_at, attempts) \
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, 0 \
             WHERE NOT EXISTS ( \
                 SELECT 1 FROM email_codes WHERE email = ?2 AND created_at > ?7) \
               AND (SELECT COUNT(*) FROM email_codes \
                    WHERE email = ?2 AND created_at >= ?8) < ?9 \
               AND (?4 IS NULL OR (SELECT COUNT(*) FROM email_codes \
                    WHERE client_digest = ?4 AND created_at >= ?8) < ?10)",
            vec![
                text(&code.id.to_string()),
                text(code.email.as_str()),
                text(code.digest.as_str()),
                optional_text(code.client.as_ref().map(ClientDigest::as_str)),
                time(code.created_at),
                time(code.expires_at),
                time(limits.cooldown_start),
                time(limits.window_start),
                JsValue::from(limits.max_per_email),
                JsValue::from(limits.max_per_client),
            ],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn revoke_code(&self, id: CodeId, now: Timestamp) -> StoreResult<()> {
        self.changes(
            "revoke_code",
            "UPDATE email_codes SET consumed_at = ?2 WHERE id = ?1 AND consumed_at IS NULL",
            vec![text(&id.to_string()), time(now)],
        )
        .await
        .map(drop)
    }

    async fn latest_active_code(
        &self,
        email: &EmailAddress,
        now: Timestamp,
    ) -> StoreResult<Option<ActiveCode>> {
        let row: Option<CodeRow> = self
            .first(
                "latest_active_code",
                "SELECT id, code_digest, expires_at, consumed_at FROM email_codes \
                 WHERE email = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 1",
                vec![text(email.as_str())],
            )
            .await?;
        row.filter(|row| row.consumed_at.is_none() && Timestamp::from_unix_ms(row.expires_at) > now)
            .map(|row| {
                Ok(ActiveCode {
                    id: CodeId::from_stored(&row.id)?,
                    digest: CodeDigest::from_stored(row.code_digest),
                })
            })
            .transpose()
    }

    async fn reserve_attempt(&self, id: CodeId, max_attempts: u32) -> StoreResult<bool> {
        self.changes(
            "reserve_attempt",
            "UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?1 AND attempts < ?2",
            vec![text(&id.to_string()), JsValue::from(max_attempts)],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn consume_code(&self, id: CodeId, now: Timestamp) -> StoreResult<bool> {
        self.changes(
            "consume_code",
            "UPDATE email_codes SET consumed_at = ?2 WHERE id = ?1 AND consumed_at IS NULL",
            vec![text(&id.to_string()), time(now)],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn account_by_email(&self, email: &EmailAddress) -> StoreResult<Option<AccountRecord>> {
        self.first::<AccountRow>(
            "account_by_email",
            concat!(
                "SELECT ",
                account_columns!(),
                " FROM accounts WHERE email = ?1"
            ),
            vec![text(email.as_str())],
        )
        .await?
        .map(AccountRow::into_record)
        .transpose()
    }

    async fn username_taken(&self, key: &str) -> StoreResult<bool> {
        Ok(self
            .first::<PingRow>(
                "username_taken",
                "SELECT 1 AS ok FROM accounts WHERE username_key = ?1",
                vec![text(key)],
            )
            .await?
            .is_some())
    }

    async fn register_account(
        &self,
        account: &NewAccount,
        code: CodeId,
        limit: Quota,
        now: Timestamp,
    ) -> StoreResult<Registered> {
        let email = text(account.email.as_str());
        let username_key = text(&account.username.key());
        let hash = optional_text(account.password.as_ref().map(PasswordHash::as_str));
        let code = text(&code.to_string());
        // One transaction. The code is claimed first, only while it is unspent and nothing stands
        // in the way: the name is free and no account with a username has the address. The
        // account is stored only under that claim, which the last statement turns into the time
        // the code was spent. Transactions are serialized, so no other request sees a claim.
        let results = self
            .batch(
                "register_account",
                vec![
                    (
                        "UPDATE email_codes SET consumed_at = -1 \
                         WHERE id = ?1 AND consumed_at IS NULL \
                           AND NOT EXISTS (SELECT 1 FROM accounts WHERE username_key = ?2) \
                           AND NOT EXISTS ( \
                             SELECT 1 FROM accounts WHERE email = ?3 AND username IS NOT NULL) \
                           AND (SELECT COUNT(DISTINCT accounts.id) FROM email_codes AS sent \
                             JOIN accounts ON accounts.email = sent.email \
                             WHERE sent.client_digest = email_codes.client_digest \
                               AND sent.consumed_at IS NOT NULL AND sent.created_at >= ?4 \
                               AND accounts.created_at >= ?4) < ?5",
                        vec![
                            code.clone(),
                            username_key.clone(),
                            email.clone(),
                            time(now - limit.per),
                            JsValue::from(limit.max),
                        ],
                    ),
                    // A new address gets an account; one made before usernames existed gains the
                    // username, and the password when there is one.
                    (
                        "INSERT INTO accounts \
                           (id, email, username, username_key, password_hash, created_at) \
                         SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS ( \
                           SELECT 1 FROM email_codes WHERE id = ?7 AND consumed_at = -1) \
                         ON CONFLICT (email) DO UPDATE SET \
                           username = excluded.username, username_key = excluded.username_key, \
                           password_hash = COALESCE(excluded.password_hash, password_hash)",
                        vec![
                            text(&account.id.to_string()),
                            email,
                            text(account.username.as_str()),
                            username_key,
                            hash,
                            time(account.created_at),
                            code.clone(),
                        ],
                    ),
                    (
                        "UPDATE email_codes SET consumed_at = ?2 WHERE id = ?1 AND consumed_at = -1",
                        vec![code.clone(), time(now)],
                    ),
                ],
            )
            .await?;
        let claimed = Self::changed(&results, 0, "register_account")? == 1;
        let stored = self.account_by_email(&account.email).await?;
        if !claimed {
            // The account whose leaving the window makes room for another from this network.
            let full: Option<CreatedRow> = self
                .first(
                    "sign_up_limit",
                    "SELECT DISTINCT accounts.id, accounts.created_at AS created_at \
                     FROM email_codes AS code \
                     JOIN email_codes AS sent ON sent.client_digest = code.client_digest \
                     JOIN accounts ON accounts.email = sent.email \
                     WHERE code.id = ?1 AND code.consumed_at IS NULL \
                       AND sent.consumed_at IS NOT NULL AND sent.created_at >= ?2 \
                       AND accounts.created_at >= ?2 \
                     ORDER BY accounts.created_at DESC LIMIT 1 OFFSET ?3",
                    vec![
                        code,
                        time(now - limit.per),
                        JsValue::from(limit.max.saturating_sub(1)),
                    ],
                )
                .await?;
            if let Some(full) = full {
                let retry_at = Timestamp::from_unix_ms(full.created_at) + limit.per;
                return Ok(Registered::TooMany { retry_at });
            }
        }
        Ok(match stored {
            Some(stored) if claimed && stored.id == account.id => Registered::Created(stored),
            Some(stored) if claimed => Registered::Completed(stored),
            Some(stored) if stored.username.is_some() => Registered::EmailTaken,
            _ if self.username_taken(&account.username.key()).await? => Registered::UsernameTaken,
            // Nothing stood in the way but the code: another request spent it first.
            _ => Registered::CodeUsed,
        })
    }

    async fn password_account(
        &self,
        login: &Login,
    ) -> StoreResult<Option<(AccountRecord, Option<PasswordHash>)>> {
        let row = match login {
            Login::Email(email) => {
                self.first::<CredentialsRow>(
                    "password_account_by_email",
                    concat!(
                        "SELECT ",
                        account_columns!(),
                        ", password_hash FROM accounts WHERE email = ?1"
                    ),
                    vec![text(email.as_str())],
                )
                .await?
            }
            Login::Username(name) => {
                self.first::<CredentialsRow>(
                    "password_account_by_username",
                    concat!(
                        "SELECT ",
                        account_columns!(),
                        ", password_hash FROM accounts WHERE username_key = ?1"
                    ),
                    vec![text(&name.key())],
                )
                .await?
            }
        };
        row.map(|row| {
            Ok((
                row.account.into_record()?,
                row.password_hash.map(PasswordHash::from_stored),
            ))
        })
        .transpose()
    }

    async fn admit_attempt(&self, attempt: &Attempt<'_>) -> StoreResult<bool> {
        // One statement, so the limit checks and the insert are atomic in D1.
        self.changes(
            "admit_attempt",
            "INSERT INTO password_attempts (login_digest, client_digest, created_at) \
             SELECT ?1, ?2, ?3 \
             WHERE (SELECT COUNT(*) FROM password_attempts \
                    WHERE login_digest = ?1 AND created_at >= ?4) < ?5 \
               AND (?2 IS NULL OR (SELECT COUNT(*) FROM password_attempts \
                    WHERE client_digest = ?2 AND created_at >= ?4) < ?6)",
            vec![
                text(attempt.key.as_str()),
                optional_text(attempt.client.map(|(client, _)| client.as_str())),
                time(attempt.now),
                time(attempt.window_start()),
                JsValue::from(attempt.max_per_key),
                attempt
                    .client
                    .map_or(JsValue::NULL, |(_, max)| JsValue::from(max)),
            ],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn attempt_retry(&self, attempt: &Attempt<'_>) -> StoreResult<Option<Timestamp>> {
        let row: Option<CreatedRow> = self
            .first(
                "attempt_retry",
                "SELECT MAX( \
                   COALESCE((SELECT created_at FROM password_attempts \
                     WHERE login_digest = ?1 AND created_at >= ?3 \
                     ORDER BY created_at DESC LIMIT 1 OFFSET ?4), 0), \
                   COALESCE((SELECT created_at FROM password_attempts \
                     WHERE client_digest = ?2 AND created_at >= ?3 \
                     ORDER BY created_at DESC LIMIT 1 OFFSET ?5), 0)) AS created_at",
                vec![
                    text(attempt.key.as_str()),
                    optional_text(attempt.client.map(|(client, _)| client.as_str())),
                    time(attempt.window_start()),
                    JsValue::from(attempt.max_per_key.saturating_sub(1)),
                    JsValue::from(attempt.client.map_or(0, |(_, max)| max.saturating_sub(1))),
                ],
            )
            .await?;
        Ok(row
            .filter(|row| row.created_at > 0)
            .map(|row| Timestamp::from_unix_ms(row.created_at) + attempt.window))
    }

    async fn set_avatar(
        &self,
        account: AccountId,
        avatar: Option<AvatarId>,
    ) -> StoreResult<Option<AvatarId>> {
        let account = text(&account.to_string());
        // A batch is one transaction, so the picture read is the one the update replaced.
        let results = self
            .batch(
                "set_avatar",
                vec![
                    (
                        "SELECT avatar_id FROM accounts WHERE id = ?1",
                        vec![account.clone()],
                    ),
                    (
                        "UPDATE accounts SET avatar_id = ?2 WHERE id = ?1",
                        vec![
                            account,
                            optional_text(avatar.map(|id| id.to_string()).as_deref()),
                        ],
                    ),
                ],
            )
            .await?;
        let previous = results
            .first()
            .ok_or(StoreError)?
            .results::<AvatarRow>()
            .map_err(failed("set_avatar"))?;
        // No row means no account: the session's account was deleted meanwhile.
        let row = previous.into_iter().next().ok_or(StoreError)?;
        row.avatar_id
            .map(|id| AvatarId::from_stored(&id))
            .transpose()
    }

    async fn avatar_in_use(&self, avatar: AvatarId) -> StoreResult<bool> {
        Ok(self
            .first::<PingRow>(
                "avatar_in_use",
                "SELECT 1 AS ok FROM accounts WHERE avatar_id = ?1",
                vec![text(&avatar.to_string())],
            )
            .await?
            .is_some())
    }

    async fn insert_session(&self, session: &NewSession) -> StoreResult<()> {
        self.changes(
            "insert_session",
            "INSERT INTO sessions (token_digest, account_id, created_at, expires_at) \
             VALUES (?1, ?2, ?3, ?4)",
            vec![
                text(session.token.as_str()),
                text(&session.account.to_string()),
                time(session.created_at),
                time(session.expires_at),
            ],
        )
        .await
        .map(drop)
    }

    async fn change_username(
        &self,
        account: AccountId,
        session: &TokenDigest,
        username: &Username,
        now: Timestamp,
    ) -> StoreResult<bool> {
        self.changes(
            "change_username",
            "UPDATE accounts SET username = ?2, username_key = ?3 WHERE id = ?1 \
               AND NOT EXISTS (SELECT 1 FROM accounts WHERE username_key = ?3 AND id <> ?1) \
               AND EXISTS (SELECT 1 FROM sessions \
                 WHERE token_digest = ?4 AND account_id = ?1 AND expires_at > ?5)",
            vec![
                text(&account.to_string()),
                text(username.as_str()),
                text(&username.key()),
                text(session.as_str()),
                time(now),
            ],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn session(
        &self,
        token: &TokenDigest,
        now: Timestamp,
    ) -> StoreResult<Option<SessionRecord>> {
        let row: Option<SessionRow> = self
            .first(
                "session",
                concat!(
                    "SELECT ",
                    account_columns!(),
                    ", sessions.expires_at AS expires_at \
                     FROM sessions JOIN accounts ON accounts.id = sessions.account_id \
                     WHERE sessions.token_digest = ?1 AND sessions.expires_at > ?2"
                ),
                vec![text(token.as_str()), time(now)],
            )
            .await?;
        row.map(|row| {
            Ok(SessionRecord {
                account: row.account.into_record()?,
                expires_at: Timestamp::from_unix_ms(row.expires_at),
            })
        })
        .transpose()
    }

    async fn session_active(&self, token: &TokenDigest, now: Timestamp) -> StoreResult<bool> {
        Ok(self
            .first::<PingRow>(
                "session_active",
                sql::SESSION_ACTIVE,
                vec![text(token.as_str()), time(now)],
            )
            .await?
            .is_some())
    }

    async fn delete_session(&self, token: &TokenDigest) -> StoreResult<()> {
        self.changes(
            "delete_session",
            "DELETE FROM sessions WHERE token_digest = ?1",
            vec![text(token.as_str())],
        )
        .await
        .map(drop)
    }

    async fn delete_stale(&self, created_before: Timestamp, now: Timestamp) -> StoreResult<()> {
        self.changes(
            "delete_stale_codes",
            "DELETE FROM email_codes WHERE created_at < ?1",
            vec![time(created_before)],
        )
        .await?;
        self.changes(
            "delete_stale_password_attempts",
            "DELETE FROM password_attempts WHERE created_at < ?1",
            vec![time(created_before)],
        )
        .await?;
        self.changes(
            "delete_expired_sessions",
            "DELETE FROM sessions WHERE expires_at <= ?1",
            vec![time(now)],
        )
        .await
        .map(drop)
    }
}

#[derive(Deserialize)]
struct RoomRow {
    id: String,
    name: String,
    owner_id: String,
    password_digest: Option<String>,
}

impl RoomRow {
    fn into_stored(self) -> StoreResult<StoredRoom> {
        Ok(StoredRoom {
            room: RoomRecord {
                id: RoomId::from_stored(&self.id)?,
                name: RoomName::from_stored(self.name),
                private: self.password_digest.is_some(),
                owner: AccountId::from_stored(&self.owner_id)?,
            },
            password: self.password_digest.map(RoomPasswordDigest::from_stored),
        })
    }
}

#[derive(Deserialize)]
struct IdRow {
    id: i64,
}

#[derive(Deserialize)]
struct CreatedRow {
    created_at: i64,
}

#[derive(Deserialize)]
struct RecentRow {
    created_at: i64,
    same: i64,
}

#[derive(Deserialize)]
struct MessageRow {
    id: i64,
    revision: i64,
    author_id: String,
    author_name: Option<String>,
    author_avatar: Option<String>,
    body: String,
    created_at: i64,
    edited_at: Option<i64>,
    deleted_at: Option<i64>,
    reply_id: Option<i64>,
    reply_author_id: Option<String>,
    reply_author_name: Option<String>,
    reply_author_avatar: Option<String>,
    reply_body: Option<String>,
    reply_deleted_at: Option<i64>,
    /// JSON: `[[reaction, count, mine], ...]` in the order the kinds were first added.
    reactions: Option<String>,
}

fn avatar(id: Option<String>) -> StoreResult<Option<AvatarId>> {
    id.map(|id| AvatarId::from_stored(&id)).transpose()
}

impl MessageRow {
    fn into_record(self) -> StoreResult<MessageRecord> {
        let reply = match (self.reply_id, self.reply_author_id) {
            (Some(id), Some(author)) => Some(ReplyRecord {
                id: MessageId::from_stored(id)?,
                author: AccountId::from_stored(&author)?,
                author_name: self.reply_author_name.map(Username::from_stored),
                author_avatar: avatar(self.reply_author_avatar)?,
                body: self.reply_body.unwrap_or_default(),
                deleted: self.reply_deleted_at.is_some(),
            }),
            _ => None,
        };
        let reactions: Vec<(String, u32, i64)> = match self.reactions.as_deref() {
            Some(json) => serde_json::from_str(json).map_err(|_| {
                tracing::error!(operation = "chat_reactions", "d1_unreadable");
                StoreError
            })?,
            None => Vec::new(),
        };
        Ok(MessageRecord {
            id: MessageId::from_stored(self.id)?,
            revision: Revision::from_stored(self.revision)?,
            author: AccountId::from_stored(&self.author_id)?,
            author_name: self.author_name.map(Username::from_stored),
            author_avatar: avatar(self.author_avatar)?,
            body: self.body,
            created_at: Timestamp::from_unix_ms(self.created_at),
            edited_at: self.edited_at.map(Timestamp::from_unix_ms),
            deleted: self.deleted_at.is_some(),
            reply,
            // Kinds this version does not know are left out.
            reactions: reactions
                .into_iter()
                .filter_map(|(name, count, mine)| {
                    Some(ReactionCount {
                        reaction: Reaction::parse(&name)?,
                        count,
                        mine: mine != 0,
                    })
                })
                .collect(),
        })
    }
}

#[derive(Deserialize)]
struct AuthorRow {
    author_id: String,
}

#[derive(Deserialize)]
struct TypistRow {
    account_id: String,
    username: Option<String>,
    since_at: i64,
}

#[derive(Deserialize)]
struct RevisionRow {
    revision: i64,
}

/// Milliseconds, ids, revisions and counts stay far below 2^53, so the conversion is exact.
fn number(value: impl Into<i64>) -> JsValue {
    JsValue::from_f64(value.into() as f64)
}

/// Columns of a room as `RoomRow` reads them; the private flag comes from the digest.
macro_rules! room_columns {
    () => {
        "id, name, owner_id, password_digest"
    };
}

/// A room's messages (`?1`) as a viewer (`?2`) sees them: with their authors' usernames and
/// pictures, the message each replies to and their reactions. The range condition follows.
macro_rules! message_query {
    () => {
        "SELECT m.id AS id, m.revision AS revision, m.author_id AS author_id, \
           a.username AS author_name, a.avatar_id AS author_avatar, m.body AS body, \
           m.created_at AS created_at, m.edited_at AS edited_at, m.deleted_at AS deleted_at, \
           p.id AS reply_id, p.author_id AS reply_author_id, pa.username AS reply_author_name, \
           pa.avatar_id AS reply_author_avatar, substr(p.body, 1, 100) AS reply_body, \
           p.deleted_at AS reply_deleted_at, \
           (SELECT json_group_array(json_array(reaction, n, mine)) FROM ( \
              SELECT reaction, COUNT(*) AS n, MAX(account_id = ?2) AS mine, \
                MIN(created_at) AS first_at \
              FROM chat_reactions WHERE message_id = m.id \
              GROUP BY reaction ORDER BY first_at)) AS reactions \
         FROM chat_messages AS m \
         LEFT JOIN accounts AS a ON a.id = m.author_id \
         LEFT JOIN chat_messages AS p ON p.id = m.reply_to \
         LEFT JOIN accounts AS pa ON pa.id = p.author_id \
         WHERE m.room_id = ?1 "
    };
}

/// The room's (`?1`) next revision, for a statement that adds or changes a message.
macro_rules! next_revision {
    () => {
        "(SELECT COALESCE(MAX(revision), 0) + 1 FROM chat_messages WHERE room_id = ?1)"
    };
}

/// After `?3`'s message `?2` was edited or deleted at `?5`, gives its newest `?4` replies (all of
/// them when negative) new revisions after the room's latest, so streams send them again with what
/// they now answer. An edit that changed nothing touches none.
const TOUCH_REPLIES: &str = "UPDATE chat_messages SET revision = \
       (SELECT MAX(revision) FROM chat_messages WHERE room_id = ?1) + reply.position \
     FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS position FROM ( \
         SELECT id FROM chat_messages \
         WHERE room_id = ?1 AND id > ?2 AND reply_to = ?2 AND deleted_at IS NULL \
         ORDER BY id DESC LIMIT ?4)) AS reply \
     WHERE chat_messages.id = reply.id \
       AND EXISTS (SELECT 1 FROM chat_messages AS parent \
                   WHERE parent.id = ?2 AND parent.author_id = ?3 \
                     AND (parent.edited_at = ?5 OR parent.deleted_at = ?5))";

/// Notifies the people a new message mentions. The message is the newest live one in room `?1`
/// by `?3` at `?4` with body `?5`, inserted just before in the same batch. Should that insert be
/// refused, the newest match is an identical earlier post, and a message that already has
/// mentions gets none again, so nothing is stored twice. Each account whose username key is in
/// the JSON array `?6`, other than the author, that can read the room (it is public, or they own
/// or joined it) gets a notification copying the room's name, the author's name (`?8` without a
/// username) and picture, and the excerpt `?7`, tagged with the mention kind `?9`. A simulated
/// post passes its claim as `?2` and lands only with it.
const NOTIFY_MENTIONS: &str = "INSERT INTO notifications \
       (owner_id, kind, room_id, message_id, author_name, author_avatar, room_name, excerpt, \
        created_at) \
     SELECT mentioned.id, ?9, m.room_id, m.id, COALESCE(author.username, ?8), \
       author.avatar_id, r.name, ?7, m.created_at \
     FROM (SELECT id, room_id, author_id, created_at FROM chat_messages \
           WHERE room_id = ?1 AND author_id = ?3 AND created_at = ?4 AND body = ?5 \
             AND deleted_at IS NULL \
           ORDER BY id DESC LIMIT 1) AS m \
     JOIN chat_rooms AS r ON r.id = m.room_id \
     LEFT JOIN accounts AS author ON author.id = m.author_id \
     JOIN accounts AS mentioned ON mentioned.username_key IN (SELECT value FROM json_each(?6)) \
     WHERE mentioned.id != m.author_id \
       AND (r.password_digest IS NULL OR r.owner_id = mentioned.id OR EXISTS ( \
         SELECT 1 FROM chat_members \
         WHERE chat_members.room_id = r.id AND chat_members.account_id = mentioned.id)) \
       AND NOT EXISTS (SELECT 1 FROM notifications WHERE message_id = m.id) \
       AND (?2 IS NULL OR EXISTS ( \
         SELECT 1 FROM chat_simulation WHERE room_id = ?1 AND claim = ?2))";

/// The values `NOTIFY_MENTIONS` binds for a message by `author` in `room` at `at`.
fn mention_values(
    room: &JsValue,
    claim: &JsValue,
    author: AccountId,
    at: Timestamp,
    body: &str,
    mentions: &Mentions,
) -> Vec<JsValue> {
    vec![
        room.clone(),
        claim.clone(),
        text(&author.to_string()),
        time(at),
        text(body),
        text(&serde_json::Value::from(mentions.keys.clone()).to_string()),
        text(&mentions.excerpt),
        text(author_name(None, &author).as_str()),
        text(NotificationKind::Mention.as_str()),
    ]
}

impl D1Store {
    /// Why an author's change to message `id` changed nothing.
    async fn unchanged(
        &self,
        room: &JsValue,
        id: MessageId,
        author: AccountId,
    ) -> StoreResult<MessageChange> {
        let row = self
            .first::<AuthorRow>(
                "chat_message_author",
                "SELECT author_id FROM chat_messages \
                 WHERE room_id = ?1 AND id = ?2 AND deleted_at IS NULL",
                vec![room.clone(), number(id)],
            )
            .await?;
        Ok(match row {
            None => MessageChange::NotFound,
            // An edit to the same text.
            Some(row) if row.author_id == author.to_string() => MessageChange::Done,
            Some(_) => MessageChange::NotAuthor,
        })
    }
}

#[async_trait]
impl ChatStore for D1Store {
    async fn rooms(&self, viewer: AccountId, limit: u32) -> StoreResult<Vec<RoomRecord>> {
        let rows: Vec<RoomRow> = self
            .all(
                "chat_rooms",
                concat!(
                    "SELECT ",
                    room_columns!(),
                    " FROM chat_rooms \
                     WHERE password_digest IS NULL OR owner_id = ?1 OR EXISTS ( \
                       SELECT 1 FROM chat_members \
                       WHERE chat_members.room_id = chat_rooms.id \
                         AND chat_members.account_id = ?1) \
                     ORDER BY password_digest IS NULL, name_key LIMIT ?2"
                ),
                vec![text(&viewer.to_string()), JsValue::from(limit)],
            )
            .await?;
        rows.into_iter()
            .map(|row| row.into_stored().map(|stored| stored.room))
            .collect()
    }

    async fn create_room(&self, room: &NewRoom, max_owned: u32) -> StoreResult<CreatedRoom> {
        // One statement, so the name and ownership checks and the insert are atomic in D1.
        let created = self
            .changes(
                "create_chat_room",
                "INSERT INTO chat_rooms \
                   (id, name, name_key, owner_id, password_digest, created_at) \
                 SELECT ?1, ?2, ?3, ?4, ?5, ?6 \
                 WHERE (SELECT COUNT(*) FROM chat_rooms WHERE owner_id = ?4) < ?7 \
                 ON CONFLICT(name_key) DO NOTHING",
                vec![
                    text(&room.id.to_string()),
                    text(room.name.as_str()),
                    text(&room.name.key()),
                    text(&room.owner.to_string()),
                    optional_text(room.password.as_ref().map(RoomPasswordDigest::as_str)),
                    time(room.created_at),
                    JsValue::from(max_owned),
                ],
            )
            .await?;
        if created == 1 {
            return Ok(CreatedRoom::Created);
        }
        Ok(if self.room_named(&room.name.key()).await?.is_some() {
            CreatedRoom::NameTaken
        } else {
            CreatedRoom::LimitReached
        })
    }

    async fn room_named(&self, key: &str) -> StoreResult<Option<StoredRoom>> {
        self.first::<RoomRow>(
            "chat_room_named",
            concat!(
                "SELECT ",
                room_columns!(),
                " FROM chat_rooms WHERE name_key = ?1"
            ),
            vec![text(key)],
        )
        .await?
        .map(RoomRow::into_stored)
        .transpose()
    }

    async fn accessible_room(
        &self,
        room: RoomId,
        viewer: AccountId,
    ) -> StoreResult<Option<RoomRecord>> {
        self.first::<RoomRow>(
            "chat_accessible_room",
            concat!(
                "SELECT ",
                room_columns!(),
                " FROM chat_rooms \
                 WHERE id = ?1 AND (password_digest IS NULL OR owner_id = ?2 OR EXISTS ( \
                   SELECT 1 FROM chat_members \
                   WHERE chat_members.room_id = ?1 AND chat_members.account_id = ?2))"
            ),
            vec![text(&room.to_string()), text(&viewer.to_string())],
        )
        .await?
        .map(|row| row.into_stored().map(|stored| stored.room))
        .transpose()
    }

    async fn delete_room(&self, room: RoomId, owner: AccountId) -> StoreResult<bool> {
        // The schema's ON DELETE CASCADE removes the room's members, messages and mentions with
        // it in the same statement; D1 enforces foreign keys, and counts the rows they remove
        // as changes, so any change means the room went.
        self.changes(
            "delete_chat_room",
            "DELETE FROM chat_rooms WHERE id = ?1 AND owner_id = ?2",
            vec![text(&room.to_string()), text(&owner.to_string())],
        )
        .await
        .map(|changes| changes > 0)
    }

    async fn add_member(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
    ) -> StoreResult<()> {
        self.changes(
            "add_chat_member",
            "INSERT INTO chat_members (room_id, account_id, joined_at) VALUES (?1, ?2, ?3) \
             ON CONFLICT(room_id, account_id) DO NOTHING",
            vec![
                text(&room.to_string()),
                text(&account.to_string()),
                time(now),
            ],
        )
        .await
        .map(drop)
    }

    async fn reserve_join_attempt(
        &self,
        account: AccountId,
        now: Timestamp,
        limit: &WindowLimit,
    ) -> StoreResult<bool> {
        self.changes(
            "reserve_chat_join",
            "INSERT INTO chat_join_attempts (account_id, room_id, created_at) \
             SELECT ?1, NULL, ?2 \
             WHERE (SELECT COUNT(*) FROM chat_join_attempts \
                    WHERE account_id = ?1 AND room_id IS NULL AND created_at >= ?3) < ?4",
            vec![
                text(&account.to_string()),
                time(now),
                time(limit.window_start),
                JsValue::from(limit.max),
            ],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn reserve_password_guess(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
        limit: &WindowLimit,
    ) -> StoreResult<bool> {
        self.changes(
            "reserve_chat_password_guess",
            "INSERT INTO chat_join_attempts (account_id, room_id, created_at) \
             SELECT ?1, ?2, ?3 \
             WHERE (SELECT COUNT(*) FROM chat_join_attempts \
                    WHERE room_id = ?2 AND created_at >= ?4) < ?5",
            vec![
                text(&account.to_string()),
                text(&room.to_string()),
                time(now),
                time(limit.window_start),
                JsValue::from(limit.max),
            ],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn join_attempt(
        &self,
        of: AttemptsOf,
        limit: &WindowLimit,
    ) -> StoreResult<Option<Timestamp>> {
        let (sql, id) = match of {
            AttemptsOf::Account(account) => (
                "SELECT created_at FROM chat_join_attempts \
                 WHERE account_id = ?1 AND room_id IS NULL AND created_at >= ?2 \
                 ORDER BY created_at DESC LIMIT 1 OFFSET ?3",
                account.to_string(),
            ),
            AttemptsOf::Room(room) => (
                "SELECT created_at FROM chat_join_attempts \
                 WHERE room_id = ?1 AND created_at >= ?2 \
                 ORDER BY created_at DESC LIMIT 1 OFFSET ?3",
                room.to_string(),
            ),
        };
        let row: Option<CreatedRow> = self
            .first(
                "chat_join_attempt",
                sql,
                vec![
                    text(&id),
                    time(limit.window_start),
                    JsValue::from(limit.max.saturating_sub(1)),
                ],
            )
            .await?;
        Ok(row.map(|row| Timestamp::from_unix_ms(row.created_at)))
    }

    async fn recent_messages(
        &self,
        author: AccountId,
        since: Timestamp,
        body: &str,
    ) -> StoreResult<Vec<(Timestamp, bool)>> {
        let rows: Vec<RecentRow> = self
            .all(
                "recent_chat_messages",
                "SELECT created_at, body = ?3 AS same FROM chat_messages \
                 WHERE author_id = ?1 AND created_at >= ?2 ORDER BY created_at DESC",
                vec![text(&author.to_string()), time(since), text(body)],
            )
            .await?;
        Ok(rows
            .into_iter()
            .map(|row| (Timestamp::from_unix_ms(row.created_at), row.same == 1))
            .collect())
    }

    async fn insert_message_within(
        &self,
        message: &NewMessage,
        limit: &WindowLimit,
        repeats: Option<u32>,
        mentions: Option<&Mentions>,
    ) -> StoreResult<Option<MessageId>> {
        let room = text(&message.room.to_string());
        let mut statements = vec![(
            concat!(
                "INSERT INTO chat_messages \
                   (room_id, author_id, body, reply_to, created_at, revision) \
                 SELECT ?1, ?2, ?3, ?4, ?5, ",
                next_revision!(),
                // One read of the author's window answers both limits.
                " WHERE NOT EXISTS (SELECT 1 FROM ( \
                   SELECT COUNT(*) AS sent, SUM(body = ?3) AS same FROM chat_messages \
                   WHERE author_id = ?2 AND created_at >= ?6) \
                   WHERE sent >= ?7 OR same >= ?8) \
                 RETURNING id"
            ),
            vec![
                room.clone(),
                text(&message.author.to_string()),
                text(&message.body),
                message.reply_to.map_or(JsValue::NULL, number),
                time(message.created_at),
                time(limit.window_start),
                JsValue::from(limit.max),
                repeats.map_or(JsValue::NULL, JsValue::from),
            ],
        )];
        // One transaction: the mentions are stored only with the message.
        if let Some(mentions) = mentions {
            statements.push((
                NOTIFY_MENTIONS,
                mention_values(
                    &room,
                    &JsValue::NULL,
                    message.author,
                    message.created_at,
                    &message.body,
                    mentions,
                ),
            ));
        }
        let results = self.batch("insert_chat_message", statements).await?;
        results
            .first()
            .ok_or(StoreError)?
            .results::<IdRow>()
            .map_err(failed("insert_chat_message"))?
            .first()
            .map(|row| MessageId::from_stored(row.id))
            .transpose()
    }

    async fn messages(
        &self,
        room: RoomId,
        viewer: AccountId,
        range: MessageRange,
        limit: u32,
    ) -> StoreResult<Vec<MessageRecord>> {
        let room = text(&room.to_string());
        let viewer = text(&viewer.to_string());
        let limit = JsValue::from(limit);
        let rows: Vec<MessageRow> = match range {
            MessageRange::Before(before) => {
                self.all(
                    "chat_messages_before",
                    concat!(
                        message_query!(),
                        "AND m.deleted_at IS NULL AND (?3 IS NULL OR m.id < ?3) \
                         ORDER BY m.id DESC LIMIT ?4"
                    ),
                    vec![room, viewer, before.map_or(JsValue::NULL, number), limit],
                )
                .await?
            }
            MessageRange::Changed(after) => {
                self.all(
                    "chat_messages_changed",
                    concat!(
                        message_query!(),
                        "AND m.revision > ?3 ORDER BY m.revision LIMIT ?4"
                    ),
                    vec![room, viewer, number(after), limit],
                )
                .await?
            }
            MessageRange::Since(since) => {
                self.all(
                    "chat_messages_since",
                    concat!(
                        message_query!(),
                        "AND m.deleted_at IS NULL AND m.created_at >= ?3 ORDER BY m.id LIMIT ?4"
                    ),
                    vec![room, viewer, time(since), limit],
                )
                .await?
            }
        };
        rows.into_iter().map(MessageRow::into_record).collect()
    }

    async fn message(
        &self,
        room: RoomId,
        id: MessageId,
        viewer: AccountId,
    ) -> StoreResult<Option<MessageRecord>> {
        self.first::<MessageRow>(
            "chat_message",
            concat!(message_query!(), "AND m.id = ?3 AND m.deleted_at IS NULL"),
            vec![
                text(&room.to_string()),
                text(&viewer.to_string()),
                number(id),
            ],
        )
        .await?
        .map(MessageRow::into_record)
        .transpose()
    }

    async fn edit_message(
        &self,
        room: RoomId,
        id: MessageId,
        author: AccountId,
        body: &str,
        now: Timestamp,
    ) -> StoreResult<MessageChange> {
        let room = text(&room.to_string());
        let author_value = text(&author.to_string());
        let results = self
            .batch(
                "edit_chat_message",
                vec![
                    (
                        concat!(
                            "UPDATE chat_messages SET body = ?4, edited_at = ?5, revision = ",
                            next_revision!(),
                            " WHERE room_id = ?1 AND id = ?2 AND author_id = ?3 \
                             AND deleted_at IS NULL AND body <> ?4"
                        ),
                        vec![
                            room.clone(),
                            number(id),
                            author_value.clone(),
                            text(body),
                            time(now),
                        ],
                    ),
                    (
                        TOUCH_REPLIES,
                        vec![
                            room.clone(),
                            number(id),
                            author_value,
                            JsValue::from(chat::MAX_TOUCHED_REPLIES),
                            time(now),
                        ],
                    ),
                ],
            )
            .await?;
        if Self::changed(&results, 0, "edit_chat_message")? == 1 {
            return Ok(MessageChange::Done);
        }
        self.unchanged(&room, id, author).await
    }

    async fn delete_message(
        &self,
        room: RoomId,
        id: MessageId,
        author: AccountId,
        now: Timestamp,
    ) -> StoreResult<MessageChange> {
        let room = text(&room.to_string());
        // One transaction: the reactions and mentions go only with the message they belong to.
        let results = self
            .batch(
                "delete_chat_message",
                vec![
                    (
                        concat!(
                            "UPDATE chat_messages SET body = '', deleted_at = ?4, revision = ",
                            next_revision!(),
                            " WHERE room_id = ?1 AND id = ?2 AND author_id = ?3 \
                             AND deleted_at IS NULL"
                        ),
                        vec![
                            room.clone(),
                            number(id),
                            text(&author.to_string()),
                            time(now),
                        ],
                    ),
                    (
                        "DELETE FROM chat_reactions WHERE message_id = ?1 AND EXISTS ( \
                           SELECT 1 FROM chat_messages \
                           WHERE id = ?1 AND deleted_at IS NOT NULL)",
                        vec![number(id)],
                    ),
                    (
                        "DELETE FROM notifications WHERE message_id = ?1 AND EXISTS ( \
                           SELECT 1 FROM chat_messages \
                           WHERE id = ?1 AND deleted_at IS NOT NULL)",
                        vec![number(id)],
                    ),
                    (
                        TOUCH_REPLIES,
                        vec![
                            room.clone(),
                            number(id),
                            text(&author.to_string()),
                            // A deletion happens once, and what it removed must go everywhere.
                            JsValue::from(-1),
                            time(now),
                        ],
                    ),
                ],
            )
            .await?;
        if Self::changed(&results, 0, "delete_chat_message")? == 1 {
            return Ok(MessageChange::Done);
        }
        self.unchanged(&room, id, author).await
    }

    async fn set_reaction(
        &self,
        room: RoomId,
        id: MessageId,
        account: AccountId,
        reaction: Reaction,
        on: bool,
        now: Timestamp,
    ) -> StoreResult<bool> {
        let room = text(&room.to_string());
        // The message's new revision sends the change to streams; its update also tells
        // whether the message exists, and the reaction is only stored or removed when it is a
        // live message of this room.
        let change = if on {
            (
                "INSERT INTO chat_reactions (message_id, account_id, reaction, created_at) \
                 SELECT ?2, ?3, ?4, ?5 WHERE EXISTS ( \
                   SELECT 1 FROM chat_messages \
                   WHERE room_id = ?1 AND id = ?2 AND deleted_at IS NULL) \
                 ON CONFLICT (message_id, account_id, reaction) DO NOTHING",
                vec![
                    room.clone(),
                    number(id),
                    text(&account.to_string()),
                    text(reaction.as_str()),
                    time(now),
                ],
            )
        } else {
            (
                "DELETE FROM chat_reactions \
                 WHERE message_id = ?2 AND account_id = ?3 AND reaction = ?4 AND EXISTS ( \
                   SELECT 1 FROM chat_messages \
                   WHERE room_id = ?1 AND id = ?2 AND deleted_at IS NULL)",
                vec![
                    room.clone(),
                    number(id),
                    text(&account.to_string()),
                    text(reaction.as_str()),
                ],
            )
        };
        let results = self
            .batch(
                "set_chat_reaction",
                vec![
                    (
                        concat!(
                            "UPDATE chat_messages SET revision = ",
                            next_revision!(),
                            " WHERE room_id = ?1 AND id = ?2 AND deleted_at IS NULL \
                               AND ?5 != EXISTS (SELECT 1 FROM chat_reactions \
                                 WHERE message_id = ?2 AND account_id = ?3 AND reaction = ?4)"
                        ),
                        vec![
                            room.clone(),
                            number(id),
                            text(&account.to_string()),
                            text(reaction.as_str()),
                            JsValue::from(i32::from(on)),
                        ],
                    ),
                    change,
                ],
            )
            .await?;
        if Self::changed(&results, 0, "set_chat_reaction")? == 1 {
            return Ok(true);
        }
        // Already so, or no such message.
        let live: Option<AuthorRow> = self
            .first(
                "chat_message_author",
                "SELECT author_id FROM chat_messages \
                 WHERE room_id = ?1 AND id = ?2 AND deleted_at IS NULL",
                vec![room, number(id)],
            )
            .await?;
        Ok(live.is_some())
    }

    async fn start_typing(
        &self,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
        until: Timestamp,
    ) -> StoreResult<()> {
        self.changes(
            "start_chat_typing",
            "INSERT INTO chat_typing (room_id, account_id, since_at, until_at) \
             VALUES (?1, ?2, ?3, ?4) \
             ON CONFLICT (room_id, account_id) DO UPDATE SET \
               since_at = CASE WHEN chat_typing.until_at <= ?3 THEN excluded.since_at \
                          ELSE chat_typing.since_at END, \
               until_at = excluded.until_at",
            vec![
                text(&room.to_string()),
                text(&account.to_string()),
                time(now),
                time(until),
            ],
        )
        .await
        .map(drop)
    }

    async fn stop_typing(&self, room: RoomId, account: AccountId) -> StoreResult<()> {
        self.changes(
            "stop_chat_typing",
            "DELETE FROM chat_typing WHERE room_id = ?1 AND account_id = ?2",
            vec![text(&room.to_string()), text(&account.to_string())],
        )
        .await
        .map(drop)
    }

    async fn activity(
        &self,
        room: RoomId,
        viewer: AccountId,
        now: Timestamp,
        max_typing: Option<u32>,
    ) -> StoreResult<RoomActivity> {
        let room = text(&room.to_string());
        // One or two indexed rows in one round trip; tests/harness/stream-reads.test.mjs holds
        // them to that.
        let mut statements = vec![(sql::ROOM_REVISION, vec![room.clone()])];
        if max_typing.is_some() {
            statements.push((
                sql::ROOM_TYPING,
                vec![
                    room,
                    text(&viewer.to_string()),
                    time(now),
                    JsValue::from(chat::store::MAX_TYPISTS_READ),
                ],
            ));
        }
        let results = self.batch("chat_activity", statements).await?;
        let revision = results
            .first()
            .ok_or(StoreError)?
            .results::<RevisionRow>()
            .map_err(failed("chat_activity"))?
            .first()
            .map_or(Ok(Revision::FIRST), |row| {
                Revision::from_stored(row.revision)
            })?;
        let typists = match (results.get(1), max_typing) {
            (Some(typing), Some(max_typing)) => {
                let mut rows = typing
                    .results::<TypistRow>()
                    .map_err(failed("chat_activity"))?;
                // SQLite counts a sort as reading a row even when there is none to sort.
                rows.sort_by(|a, b| (a.since_at, &a.account_id).cmp(&(b.since_at, &b.account_id)));
                rows.truncate(usize::try_from(max_typing).unwrap_or(usize::MAX));
                let typists = rows
                    .into_iter()
                    .map(|row| {
                        Ok(Typist {
                            account: AccountId::from_stored(&row.account_id)?,
                            name: row.username.map(Username::from_stored),
                        })
                    })
                    .collect::<StoreResult<_>>()?;
                Some(typists)
            }
            _ => None,
        };
        Ok(RoomActivity { revision, typists })
    }

    async fn delete_stale(
        &self,
        join_attempts_before: Timestamp,
        now: Timestamp,
    ) -> StoreResult<()> {
        self.batch(
            "delete_stale_chat_rows",
            vec![
                (
                    "DELETE FROM chat_join_attempts WHERE created_at < ?1",
                    vec![time(join_attempts_before)],
                ),
                (
                    "DELETE FROM chat_typing WHERE until_at <= ?1",
                    vec![time(now)],
                ),
            ],
        )
        .await
        .map(drop)
    }
}

/// An alert row; enums are their wire names.
#[derive(Deserialize)]
struct AlertRow {
    id: String,
    owner_id: String,
    instrument: String,
    metric: String,
    condition: String,
    level: f64,
    frequency: String,
    expires_at: Option<i64>,
    message: Option<String>,
    status: String,
    side: Option<String>,
    trigger_count: u32,
    last_triggered_at: Option<i64>,
    last_value: Option<f64>,
    revision: i64,
    created_at: i64,
    updated_at: i64,
}

/// A stored wire name, which only this adapter writes.
fn stored<T>(value: &str, parse: fn(&str) -> Option<T>) -> StoreResult<T> {
    parse(value).ok_or(StoreError)
}

impl AlertRow {
    fn into_record(self) -> StoreResult<AlertRecord> {
        Ok(AlertRecord {
            id: AlertId::from_stored(&self.id)?,
            owner: AccountId::from_stored(&self.owner_id)?,
            definition: AlertDefinition {
                instrument: stored(&self.instrument, InstrumentId::parse)?,
                metric: stored(&self.metric, AlertMetric::parse)?,
                condition: stored(&self.condition, AlertCondition::parse)?,
                level: self.level,
                frequency: stored(&self.frequency, AlertFrequency::parse)?,
                expires_at: self.expires_at.map(Timestamp::from_unix_ms),
                message: self.message,
            },
            status: stored(&self.status, AlertStatus::parse)?,
            side: self
                .side
                .map(|side| stored(&side, AlertSide::parse))
                .transpose()?,
            trigger_count: self.trigger_count,
            last_triggered_at: self.last_triggered_at.map(Timestamp::from_unix_ms),
            last_value: self.last_value,
            revision: Revision::from_stored(self.revision)?,
            created_at: Timestamp::from_unix_ms(self.created_at),
            updated_at: Timestamp::from_unix_ms(self.updated_at),
        })
    }
}

/// A notification row: the columns of its `kind` are set, the others null.
#[derive(Deserialize)]
struct NotificationRow {
    id: i64,
    kind: String,
    alert_id: Option<String>,
    instrument: Option<String>,
    metric: Option<String>,
    condition: Option<String>,
    level: Option<f64>,
    value: Option<f64>,
    message: Option<String>,
    room_id: Option<String>,
    message_id: Option<i64>,
    author_name: Option<String>,
    author_avatar: Option<String>,
    room_name: Option<String>,
    excerpt: Option<String>,
    created_at: i64,
    read_at: Option<i64>,
}

/// A column its kind always sets.
fn required<T>(value: Option<T>) -> StoreResult<T> {
    value.ok_or_else(|| {
        tracing::error!(operation = "notifications", "d1_unreadable");
        StoreError
    })
}

impl NotificationRow {
    /// The record. Reads select only the kinds this version knows (`known_kinds`).
    fn into_record(self) -> StoreResult<NotificationRecord> {
        let kind = stored(&self.kind, NotificationKind::parse)?;
        let notice = match kind {
            NotificationKind::Alert | NotificationKind::Delisting => Notice::Alert(AlertNotice {
                alert: self
                    .alert_id
                    .as_deref()
                    .map(AlertId::from_stored)
                    .transpose()?,
                instrument: stored(&required(self.instrument)?, InstrumentId::parse)?,
                metric: stored(&required(self.metric)?, AlertMetric::parse)?,
                condition: stored(&required(self.condition)?, AlertCondition::parse)?,
                level: required(self.level)?,
                cause: if kind == NotificationKind::Delisting {
                    AlertCause::Delisted
                } else {
                    AlertCause::Triggered(required(self.value)?)
                },
                message: self.message,
            }),
            NotificationKind::Mention => Notice::Mention(MentionNotice {
                room: RoomId::from_stored(&required(self.room_id)?)?,
                room_name: RoomName::from_stored(required(self.room_name)?),
                message: MessageId::from_stored(required(self.message_id)?)?,
                author_name: AuthorName::trusted(required(self.author_name)?),
                author_avatar: avatar(self.author_avatar)?,
                excerpt: required(self.excerpt)?,
            }),
        };
        Ok(NotificationRecord {
            id: NotificationId::from_stored(self.id)?,
            notice,
            created_at: Timestamp::from_unix_ms(self.created_at),
            read: self.read_at.is_some(),
        })
    }
}

/// `kinds` as a JSON array of wire names, for `kind IN (SELECT value FROM json_each(?))`.
fn kinds(kinds: &[NotificationKind]) -> JsValue {
    let names: serde_json::Value = kinds.iter().map(|kind| kind.as_str()).collect();
    text(&names.to_string())
}

/// Every kind this version knows. Reads select only these, so a row written by a newer version
/// is passed over by every read, and a stream's cursor never waits on it.
fn known_kinds() -> JsValue {
    kinds(NotificationKind::ALL)
}

#[derive(Deserialize)]
struct KindCountRow {
    kind: String,
    count: u32,
}

/// Columns of an alert as `AlertRow` reads them.
/// Moves account `?1`'s alert version on, in the transaction of a change to its alerts, so its
/// streams read them again. A notification does so by itself (migration 0006).
const MOVE_ALERT_VERSION: &str =
    "UPDATE accounts SET alert_version = alert_version + 1 WHERE id = ?1";

/// The same, only when alert `?2` now carries the write `?3`.
const MOVE_ALERT_VERSION_IF_CLAIMED: &str = "UPDATE accounts SET alert_version = alert_version + 1 \
     WHERE id = ?1 AND EXISTS (SELECT 1 FROM alerts WHERE id = ?2 AND claim = ?3)";

#[derive(Deserialize)]
struct AlertVersionRow {
    alert_version: i64,
}

impl AlertVersionRow {
    fn into_version(self) -> StoreResult<AlertVersion> {
        AlertVersion::from_stored(self.alert_version)
    }
}

/// The owner's alerts, newest first.
fn alert_records(rows: Vec<AlertRow>) -> StoreResult<Vec<AlertRecord>> {
    let mut records = rows
        .into_iter()
        .map(AlertRow::into_record)
        .collect::<StoreResult<Vec<_>>>()?;
    records.sort_by_cached_key(|alert| (Reverse(alert.created_at), alert.id.to_string()));
    Ok(records)
}

fn notification_records(rows: Vec<NotificationRow>) -> StoreResult<Vec<NotificationRecord>> {
    rows.into_iter().map(NotificationRow::into_record).collect()
}

fn optional_time(value: Option<Timestamp>) -> JsValue {
    value.map_or(JsValue::NULL, time)
}

fn optional_number(value: Option<f64>) -> JsValue {
    value.map_or(JsValue::NULL, JsValue::from_f64)
}

#[async_trait]
impl AlertStore for D1Store {
    async fn alerts(&self, owner: AccountId) -> StoreResult<Vec<AlertRecord>> {
        alert_records(
            self.all("alerts", sql::OWNER_ALERTS, vec![text(&owner.to_string())])
                .await?,
        )
    }

    async fn alert(&self, owner: AccountId, id: AlertId) -> StoreResult<Option<AlertRecord>> {
        self.first::<AlertRow>(
            "alert",
            concat!(
                "SELECT ",
                sql::alert_columns!(),
                " FROM alerts WHERE id = ?1 AND owner_id = ?2"
            ),
            vec![text(&id.to_string()), text(&owner.to_string())],
        )
        .await?
        .map(AlertRow::into_record)
        .transpose()
    }

    async fn insert_alert(&self, alert: &AlertRecord, max: u32) -> StoreResult<bool> {
        let definition = &alert.definition;
        // One statement, so the count and the insert are atomic in D1.
        self.change_alerts(
            alert.owner,
            "insert_alert",
            concat!(
                "INSERT INTO alerts (",
                sql::alert_columns!(),
                ") SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17 \
                 WHERE (SELECT COUNT(*) FROM alerts WHERE owner_id = ?2) < ?18"
            ),
            vec![
                text(&alert.id.to_string()),
                text(&alert.owner.to_string()),
                text(definition.instrument.as_str()),
                text(definition.metric.as_str()),
                text(definition.condition.as_str()),
                JsValue::from_f64(definition.level),
                text(definition.frequency.as_str()),
                optional_time(definition.expires_at),
                optional_text(definition.message.as_deref()),
                text(alert.status.as_str()),
                optional_text(alert.side.map(AlertSide::as_str)),
                JsValue::from(alert.trigger_count),
                optional_time(alert.last_triggered_at),
                optional_number(alert.last_value),
                number(alert.revision),
                time(alert.created_at),
                time(alert.updated_at),
                JsValue::from(max),
            ],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn update_alert(
        &self,
        alert: &AlertRecord,
        notification: Option<&AlertNotice>,
    ) -> StoreResult<bool> {
        // The write names itself, and the notification is stored only if this write is the one
        // the alert now carries, in the same transaction. The definition is the one the
        // revision was read with, so only the evaluation state is written.
        let claim = uuid::Uuid::new_v4().to_string();
        let mut statements = vec![(
            "UPDATE alerts SET status = ?3, side = ?4, trigger_count = ?5, \
               last_triggered_at = ?6, last_value = ?7, updated_at = ?8, claim = ?9, \
               revision = revision + 1 \
             WHERE id = ?1 AND owner_id = ?2 AND revision = ?10",
            vec![
                text(&alert.id.to_string()),
                text(&alert.owner.to_string()),
                text(alert.status.as_str()),
                optional_text(alert.side.map(AlertSide::as_str)),
                JsValue::from(alert.trigger_count),
                optional_time(alert.last_triggered_at),
                optional_number(alert.last_value),
                time(alert.updated_at),
                text(&claim),
                number(alert.revision),
            ],
        )];
        if notification.is_none() {
            statements.push((
                MOVE_ALERT_VERSION_IF_CLAIMED,
                vec![
                    text(&alert.owner.to_string()),
                    text(&alert.id.to_string()),
                    text(&claim),
                ],
            ));
        }
        if let Some(notice) = notification {
            statements.push((
                "INSERT INTO notifications (owner_id, kind, alert_id, instrument, metric, \
                   condition, level, value, message, created_at) \
                 SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 \
                 WHERE EXISTS (SELECT 1 FROM alerts WHERE id = ?11 AND claim = ?12)",
                vec![
                    text(&alert.owner.to_string()),
                    text(notice.cause.kind().as_str()),
                    optional_text(notice.alert.map(|id| id.to_string()).as_deref()),
                    text(notice.instrument.as_str()),
                    text(notice.metric.as_str()),
                    text(notice.condition.as_str()),
                    JsValue::from_f64(notice.level),
                    optional_number(notice.cause.value()),
                    optional_text(notice.message.as_deref()),
                    time(alert.updated_at),
                    text(&alert.id.to_string()),
                    text(&claim),
                ],
            ));
        }
        let results = self.batch("update_alert", statements).await?;
        Ok(Self::changed(&results, 0, "update_alert")? == 1)
    }

    async fn edit_alert(
        &self,
        owner: AccountId,
        id: AlertId,
        definition: &AlertDefinition,
        side: Option<AlertSide>,
        now: Timestamp,
    ) -> StoreResult<bool> {
        self.change_alerts(
            owner,
            "edit_alert",
            "UPDATE alerts SET instrument = ?3, metric = ?4, condition = ?5, level = ?6, \
               frequency = ?7, expires_at = ?8, message = ?9, status = ?10, side = ?11, \
               updated_at = ?12, revision = revision + 1 \
             WHERE id = ?1 AND owner_id = ?2",
            vec![
                text(&id.to_string()),
                text(&owner.to_string()),
                text(definition.instrument.as_str()),
                text(definition.metric.as_str()),
                text(definition.condition.as_str()),
                JsValue::from_f64(definition.level),
                text(definition.frequency.as_str()),
                optional_time(definition.expires_at),
                optional_text(definition.message.as_deref()),
                text(AlertStatus::Active.as_str()),
                optional_text(side.map(AlertSide::as_str)),
                time(now),
            ],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn delete_alert(&self, owner: AccountId, id: AlertId) -> StoreResult<bool> {
        // The schema's ON DELETE SET NULL keeps the alert's notifications without it. D1 counts
        // the rows it changes that way too, so any change means the alert went.
        self.change_alerts(
            owner,
            "delete_alert",
            "DELETE FROM alerts WHERE id = ?1 AND owner_id = ?2",
            vec![text(&id.to_string()), text(&owner.to_string())],
        )
        .await
        .map(|changes| changes > 0)
    }

    async fn restart_alerts(
        &self,
        owner: AccountId,
        restarts: &[Restart],
        now: Timestamp,
    ) -> StoreResult<()> {
        let restarts: serde_json::Value = restarts
            .iter()
            .map(|restart| {
                serde_json::json!({
                    "id": restart.id.to_string(),
                    "revision": restart.revision,
                    "side": restart.side.map(AlertSide::as_str),
                })
            })
            .collect();
        // One statement, so every restart lands or none does. Each requires the revision its
        // side was computed from, so an alert edited meanwhile keeps the edit.
        self.change_alerts(
            owner,
            "restart_alerts",
            "UPDATE alerts SET status = ?3, side = json_extract(restart.value, '$.side'), \
               updated_at = ?4, revision = alerts.revision + 1 \
             FROM json_each(?2) AS restart \
             WHERE alerts.owner_id = ?1 \
               AND alerts.id = json_extract(restart.value, '$.id') \
               AND alerts.revision = json_extract(restart.value, '$.revision')",
            vec![
                text(&owner.to_string()),
                text(&restarts.to_string()),
                text(AlertStatus::Active.as_str()),
                time(now),
            ],
        )
        .await
        .map(drop)
    }

    async fn delete_alerts(&self, owner: AccountId, ids: &[AlertId]) -> StoreResult<()> {
        let ids: serde_json::Value = ids.iter().map(ToString::to_string).collect();
        // One statement. The schema's ON DELETE SET NULL keeps their notifications without
        // them; nothing here reads the change count, which D1 inflates with those rows.
        self.change_alerts(
            owner,
            "delete_alerts",
            "DELETE FROM alerts WHERE owner_id = ?1 AND id IN (SELECT value FROM json_each(?2))",
            vec![text(&owner.to_string()), text(&ids.to_string())],
        )
        .await
        .map(drop)
    }

    async fn version(&self, owner: AccountId) -> StoreResult<AlertVersion> {
        // One row; streams read it every second. No account has no alerts.
        self.first::<AlertVersionRow>(
            "alert_version",
            sql::ALERT_VERSION,
            vec![text(&owner.to_string())],
        )
        .await?
        .map_or(Ok(AlertVersion::FIRST), AlertVersionRow::into_version)
    }

    async fn watch(
        &self,
        owner: AccountId,
        after: Option<NotificationId>,
        limit: u32,
    ) -> StoreResult<Watched> {
        let owner = text(&owner.to_string());
        // One transaction, so the version is the one the rest was read at.
        let results = self
            .batch(
                "watch_alerts",
                vec![
                    (sql::ALERT_VERSION, vec![owner.clone()]),
                    (sql::OWNER_ALERTS, vec![owner.clone()]),
                    (
                        sql::NEW_NOTIFICATIONS,
                        vec![
                            owner,
                            // Ids start at 1, and a bound is what lets the index start there.
                            after.map_or(JsValue::from(0), number),
                            JsValue::from(limit),
                            known_kinds(),
                        ],
                    ),
                ],
            )
            .await?;
        let [version, alerts, notifications] = results.as_slice() else {
            return Err(StoreError);
        };
        Ok(Watched {
            version: version
                .results::<AlertVersionRow>()
                .map_err(failed("watch_alerts"))?
                .pop()
                .map_or(Ok(AlertVersion::FIRST), AlertVersionRow::into_version)?,
            alerts: alert_records(alerts.results().map_err(failed("watch_alerts"))?)?,
            notifications: notification_records(
                notifications.results().map_err(failed("watch_alerts"))?,
            )?,
        })
    }

    async fn notify_delisted(
        &self,
        instrument: &InstrumentId,
        delisted_at: Timestamp,
        now: Timestamp,
    ) -> StoreResult<u32> {
        let changes = self
            .changes(
                "notify_delisted",
                "INSERT INTO notifications (owner_id, kind, alert_id, instrument, metric, \
                   condition, level, message, created_at) \
                 SELECT a.owner_id, ?3, a.id, a.instrument, a.metric, a.condition, a.level, \
                   a.message, ?4 \
                 FROM alerts AS a \
                 WHERE a.instrument = ?1 AND a.status = ?5 \
                   AND NOT EXISTS (SELECT 1 FROM notifications AS n \
                     WHERE n.alert_id = a.id AND n.kind = ?3 AND n.created_at >= ?2)",
                vec![
                    text(instrument.as_str()),
                    time(delisted_at),
                    text(NotificationKind::Delisting.as_str()),
                    time(now),
                    text(AlertStatus::Active.as_str()),
                ],
            )
            .await?;
        Ok(u32::try_from(changes).unwrap_or(u32::MAX))
    }
}

#[async_trait]
impl NotificationStore for D1Store {
    async fn notifications(&self, owner: AccountId, limit: u32) -> StoreResult<NotificationPage> {
        let owner = text(&owner.to_string());
        let results = self
            .batch(
                "notifications",
                vec![
                    (
                        concat!(
                            "SELECT ",
                            sql::notification_columns!(),
                            " FROM notifications \
                             WHERE owner_id = ?1 AND kind IN (SELECT value FROM json_each(?3)) \
                             ORDER BY id DESC LIMIT ?2"
                        ),
                        vec![owner.clone(), JsValue::from(limit), known_kinds()],
                    ),
                    (
                        "SELECT kind, COUNT(*) AS count FROM notifications \
                         WHERE owner_id = ?1 AND read_at IS NULL GROUP BY kind",
                        vec![owner],
                    ),
                ],
            )
            .await?;
        let [page, unread] = results.as_slice() else {
            return Err(StoreError);
        };
        let mut counts = UnreadCounts::default();
        for row in unread
            .results::<KindCountRow>()
            .map_err(failed("notifications"))?
        {
            if let Some(kind) = NotificationKind::parse(&row.kind) {
                *counts.of(kind) = row.count;
            }
        }
        Ok(NotificationPage {
            notifications: notification_records(page.results().map_err(failed("notifications"))?)?,
            unread: counts,
        })
    }

    async fn mark_read(
        &self,
        owner: AccountId,
        which: Notifications<'_>,
        read: bool,
        now: Timestamp,
    ) -> StoreResult<bool> {
        let read_at = if read { time(now) } else { JsValue::NULL };
        let owner = text(&owner.to_string());
        match which {
            // Rows already marked keep their time.
            Notifications::Of(of) => self
                .changes(
                    "mark_notifications",
                    "UPDATE notifications SET read_at = ?2 \
                     WHERE owner_id = ?1 AND (read_at IS NULL) = (?2 IS NOT NULL) \
                       AND kind IN (SELECT value FROM json_each(?3))",
                    vec![owner, read_at, kinds(of)],
                )
                .await
                .map(|_| true),
            Notifications::One(id) => self
                .changes(
                    "mark_notification",
                    "UPDATE notifications \
                     SET read_at = CASE WHEN ?3 IS NULL THEN NULL ELSE COALESCE(read_at, ?3) END \
                     WHERE owner_id = ?1 AND id = ?2",
                    vec![owner, number(id), read_at],
                )
                .await
                .map(|changes| changes == 1),
        }
    }

    async fn delete_notification(&self, owner: AccountId, id: NotificationId) -> StoreResult<bool> {
        self.changes(
            "delete_notification",
            "DELETE FROM notifications WHERE owner_id = ?1 AND id = ?2",
            vec![text(&owner.to_string()), number(id)],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn delete_read(&self, owner: AccountId, of: &[NotificationKind]) -> StoreResult<()> {
        self.changes(
            "delete_read_notifications",
            "DELETE FROM notifications WHERE owner_id = ?1 AND read_at IS NOT NULL \
               AND kind IN (SELECT value FROM json_each(?2))",
            vec![text(&owner.to_string()), kinds(of)],
        )
        .await
        .map(drop)
    }

    async fn delete_stale(&self, created_before: Timestamp) -> StoreResult<()> {
        self.changes(
            "delete_stale_notifications",
            "DELETE FROM notifications WHERE created_at < ?1",
            vec![time(created_before)],
        )
        .await
        .map(drop)
    }
}

/// R2 adapter for profile pictures, stored under `avatars/<id>` with their content type.
struct R2Pictures(SendWrapper<Bucket>);

fn picture_key(id: AvatarId) -> String {
    format!("avatars/{id}")
}

fn r2_failed(operation: &'static str) -> impl Fn(worker::Error) -> StoreError {
    move |_| {
        tracing::error!(operation, "r2_failed");
        StoreError
    }
}

#[async_trait]
impl PictureStore for R2Pictures {
    async fn put(&self, id: AvatarId, image: &AvatarImage) -> StoreResult<()> {
        let bucket = &self.0;
        async move {
            bucket
                .put(picture_key(id), image.bytes.clone())
                .http_metadata(HttpMetadata {
                    content_type: Some(image.kind.as_str().to_owned()),
                    ..HttpMetadata::default()
                })
                .execute()
                .await
                .map(drop)
                .map_err(r2_failed("put_picture"))
        }
        .into_send()
        .await
    }

    async fn get(&self, id: AvatarId) -> StoreResult<Option<Vec<u8>>> {
        let bucket = &self.0;
        async move {
            let Some(object) = bucket
                .get(picture_key(id))
                .execute()
                .await
                .map_err(r2_failed("get_picture"))?
            else {
                return Ok(None);
            };
            let body = object.body().ok_or_else(|| {
                tracing::error!(operation = "get_picture", "r2_body_missing");
                StoreError
            })?;
            body.bytes()
                .await
                .map(Some)
                .map_err(r2_failed("read_picture"))
        }
        .into_send()
        .await
    }

    async fn delete(&self, id: AvatarId) -> StoreResult<()> {
        let bucket = &self.0;
        async move {
            bucket
                .delete(picture_key(id))
                .await
                .map_err(r2_failed("delete_picture"))
        }
        .into_send()
        .await
    }
}

/// Fetches simulated people's pictures over HTTPS. The URLs are the simulation's constants,
/// never a request's input; the bytes are checked as any upload before they are stored.
struct WebPictures;

#[async_trait]
impl PictureSource for WebPictures {
    async fn fetch(&self, url: &str) -> Option<Vec<u8>> {
        let url = url.to_owned();
        async move {
            let request = async {
                let mut response = Fetch::Url(url.parse().ok()?).send().await.ok()?;
                if response.status_code() != 200 {
                    return None;
                }
                response.bytes().await.ok()
            };
            let request = std::pin::pin!(request);
            let timeout = std::pin::pin!(Delay::from(PICTURE_TIMEOUT));
            match select(request, timeout).await {
                Either::Left((bytes, _)) => bytes,
                Either::Right(_) => None,
            }
        }
        .into_send()
        .await
    }
}

#[derive(Deserialize)]
struct SeededPersonRow {
    id: String,
    avatar_id: Option<String>,
}

#[derive(Deserialize)]
struct PlayedRow {
    until_at: i64,
}

/// Whether the claim (`?1` room, `?2` claim) is the one that last played the room.
macro_rules! claimed {
    () => {
        "EXISTS (SELECT 1 FROM chat_simulation WHERE room_id = ?1 AND claim = ?2)"
    };
}

/// The live message (`?3` id, or `?4` author and `?5` time) a simulated event points at, in
/// room `?1`.
macro_rules! target {
    () => {
        "room_id = ?1 AND deleted_at IS NULL \
         AND (id = ?3 OR (?3 IS NULL AND author_id = ?4 AND created_at = ?5))"
    };
}

fn target_values(target: Target) -> [JsValue; 3] {
    match target {
        Target::Message(id) => [number(id), JsValue::NULL, JsValue::NULL],
        Target::Said { author, at } => [JsValue::NULL, text(&author.to_string()), time(at)],
    }
}

#[async_trait]
impl SimulationStore for D1Store {
    async fn seed(
        &self,
        people: &[SeedPerson],
        rooms: &[SeedRoom],
        now: Timestamp,
    ) -> StoreResult<Seeded> {
        let mut statements: Vec<(&'static str, Vec<JsValue>)> = Vec::new();
        for person in people {
            statements.push((
                "INSERT INTO accounts (id, email, created_at, username, username_key) \
                 VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING",
                vec![
                    text(&person.id.to_string()),
                    text(&person.email),
                    time(now),
                    text(person.username.as_str()),
                    text(&person.username.key()),
                ],
            ));
        }
        for room in rooms {
            statements.push((
                "INSERT INTO chat_rooms \
                   (id, name, name_key, owner_id, password_digest, created_at) \
                 SELECT ?1, ?2, ?3, ?4, NULL, ?5 \
                 WHERE EXISTS (SELECT 1 FROM accounts WHERE id = ?4) \
                 ON CONFLICT DO NOTHING",
                vec![
                    text(&room.id.to_string()),
                    text(room.name.as_str()),
                    text(&room.name.key()),
                    text(&room.owner.to_string()),
                    time(now),
                ],
            ));
        }
        self.batch("seed_chat_simulation", statements).await?;
        let ids = |values: Vec<String>| text(&serde_json::Value::from(values).to_string());
        let people_rows: Vec<SeededPersonRow> = self
            .all(
                "seeded_chat_people",
                "SELECT id, avatar_id FROM accounts \
                 WHERE id IN (SELECT value FROM json_each(?1))",
                vec![ids(people
                    .iter()
                    .map(|person| person.id.to_string())
                    .collect())],
            )
            .await?;
        let room_rows: Vec<IdText> = self
            .all(
                "seeded_chat_rooms",
                "SELECT id FROM chat_rooms WHERE id IN (SELECT value FROM json_each(?1))",
                vec![ids(rooms.iter().map(|room| room.id.to_string()).collect())],
            )
            .await?;
        Ok(Seeded {
            people: people_rows
                .into_iter()
                .map(|row| Ok((AccountId::from_stored(&row.id)?, avatar(row.avatar_id)?)))
                .collect::<StoreResult<_>>()?,
            rooms: room_rows
                .into_iter()
                .map(|row| RoomId::from_stored(&row.id))
                .collect::<StoreResult<_>>()?,
        })
    }

    async fn played_until(&self, room: RoomId) -> StoreResult<Option<Timestamp>> {
        Ok(self
            .first::<PlayedRow>(
                "chat_simulation_played",
                "SELECT until_at FROM chat_simulation WHERE room_id = ?1",
                vec![text(&room.to_string())],
            )
            .await?
            .map(|row| Timestamp::from_unix_ms(row.until_at)))
    }

    async fn play(
        &self,
        room: RoomId,
        from: Option<Timestamp>,
        to: Timestamp,
        events: &[Event],
    ) -> StoreResult<bool> {
        let room_value = text(&room.to_string());
        // Every event checks the claim, so only the request that moved the room on writes.
        let claim = text(&uuid::Uuid::new_v4().to_string());
        let mut statements: Vec<(&'static str, Vec<JsValue>)> = vec![match from {
            None => (
                "INSERT INTO chat_simulation (room_id, claim, until_at) VALUES (?1, ?2, ?3) \
                 ON CONFLICT (room_id) DO NOTHING",
                vec![room_value.clone(), claim.clone(), time(to)],
            ),
            Some(from) => (
                "UPDATE chat_simulation SET claim = ?2, until_at = ?3 \
                 WHERE room_id = ?1 AND until_at = ?4",
                vec![room_value.clone(), claim.clone(), time(to), time(from)],
            ),
        }];
        for event in events {
            match event {
                Event::Post {
                    author,
                    at,
                    body,
                    reply_to,
                } => {
                    let [reply_id, reply_author, reply_at] = reply_to
                        .map_or([JsValue::NULL, JsValue::NULL, JsValue::NULL], target_values);
                    statements.push((
                        concat!(
                            "INSERT INTO chat_messages \
                               (room_id, author_id, body, reply_to, created_at, revision) \
                             SELECT ?1, ?6, ?7, (SELECT id FROM chat_messages WHERE ",
                            target!(),
                            "), ?8, ",
                            next_revision!(),
                            " WHERE ",
                            claimed!(),
                            " AND EXISTS (SELECT 1 FROM accounts WHERE id = ?6)"
                        ),
                        vec![
                            room_value.clone(),
                            claim.clone(),
                            reply_id,
                            reply_author,
                            reply_at,
                            text(&author.to_string()),
                            text(body),
                            time(*at),
                        ],
                    ));
                    if let Some(mentions) = Mentions::of(body) {
                        statements.push((
                            NOTIFY_MENTIONS,
                            mention_values(&room_value, &claim, *author, *at, body, &mentions),
                        ));
                    }
                }
                Event::Edit {
                    author,
                    said_at,
                    at,
                    body,
                } => {
                    let [id, author, said] = target_values(Target::Said {
                        author: *author,
                        at: *said_at,
                    });
                    statements.push((
                        concat!(
                            "UPDATE chat_messages SET body = ?6, edited_at = ?7, revision = ",
                            next_revision!(),
                            " WHERE ",
                            target!(),
                            " AND ",
                            claimed!()
                        ),
                        vec![
                            room_value.clone(),
                            claim.clone(),
                            id,
                            author,
                            said,
                            text(body),
                            time(*at),
                        ],
                    ));
                }
                Event::React {
                    target,
                    by,
                    reaction,
                    at,
                } => {
                    let [id, author, said] = target_values(*target);
                    statements.push((
                        concat!(
                            "INSERT INTO chat_reactions \
                               (message_id, account_id, reaction, created_at) \
                             SELECT id, ?6, ?7, ?8 FROM chat_messages WHERE ",
                            target!(),
                            " AND ",
                            claimed!(),
                            " AND EXISTS (SELECT 1 FROM accounts WHERE id = ?6) \
                             ON CONFLICT (message_id, account_id, reaction) DO NOTHING"
                        ),
                        vec![
                            room_value.clone(),
                            claim.clone(),
                            id.clone(),
                            author.clone(),
                            said.clone(),
                            text(&by.to_string()),
                            text(reaction.as_str()),
                            time(*at),
                        ],
                    ));
                    statements.push((
                        concat!(
                            "UPDATE chat_messages SET revision = ",
                            next_revision!(),
                            " WHERE ",
                            target!(),
                            " AND ",
                            claimed!()
                        ),
                        vec![room_value.clone(), claim.clone(), id, author, said],
                    ));
                }
            }
        }
        let results = self.batch("play_chat_simulation", statements).await?;
        Ok(results
            .first()
            .ok_or(StoreError)?
            .meta()
            .map_err(failed("play_chat_simulation"))?
            .and_then(|meta| meta.changes)
            == Some(1))
    }
}

#[derive(Deserialize)]
struct IdText {
    id: String,
}

/// A stored market; the kind is its wire name.
#[derive(Deserialize)]
struct MarketInstrumentRow {
    id: String,
    coin: String,
    base: String,
    name: String,
    quote: String,
    kind: String,
    price_decimals: u8,
    venue: String,
    position: u32,
    listed: i64,
    listed_at: i64,
    low_volume_since: Option<i64>,
    delisted_at: Option<i64>,
}

impl MarketInstrumentRow {
    fn into_record(self) -> StoreResult<StoredInstrument> {
        Ok(StoredInstrument {
            instrument: Instrument {
                id: stored(&self.id, InstrumentId::parse)?,
                base: self.base,
                name: self.name,
                quote: self.quote,
                kind: stored(&self.kind, InstrumentKind::parse)?,
                price_decimals: self.price_decimals,
                venue: self.venue,
            },
            coin: self.coin,
            position: self.position,
            listed: self.listed != 0,
            listed_at: Timestamp::from_unix_ms(self.listed_at),
            low_volume_since: self.low_volume_since.map(Timestamp::from_unix_ms),
            delisted_at: self.delisted_at.map(Timestamp::from_unix_ms),
        })
    }
}

#[derive(Deserialize)]
struct CandleRow {
    time_ms: i64,
    open: f64,
    high: f64,
    low: f64,
    close: f64,
    volume: f64,
}

#[derive(Deserialize)]
struct MarketStateRow {
    catalog: i64,
    complete: Option<String>,
}

#[derive(Deserialize)]
struct DueSyncRow {
    synced_at: i64,
    #[serde(flatten)]
    instrument: MarketInstrumentRow,
}

#[derive(Deserialize)]
struct SyncRow {
    instrument: String,
    interval: String,
    synced_at: i64,
}

const SAVE_INSTRUMENT: &str = concat!(
    "INSERT INTO market_instruments (",
    sql::instrument_columns!(),
    ") VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13) \
     ON CONFLICT (id) DO UPDATE SET coin = excluded.coin, base = excluded.base, \
       name = excluded.name, quote = excluded.quote, kind = excluded.kind, \
       price_decimals = excluded.price_decimals, venue = excluded.venue, \
       position = excluded.position, listed = excluded.listed, listed_at = excluded.listed_at, \
       low_volume_since = excluded.low_volume_since, delisted_at = excluded.delisted_at"
);

/// Inserts the candles of `?3`, a JSON array of `[time_ms, open, high, low, close, volume]`, in
/// one statement however many there are.
const SAVE_CANDLES: &str = "INSERT INTO market_candles \
       (instrument, interval, time_ms, open, high, low, close, volume) \
     SELECT ?1, ?2, json_extract(value, '$[0]'), json_extract(value, '$[1]'), \
       json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'), \
       json_extract(value, '$[5]') \
     FROM json_each(?3) WHERE true \
     ON CONFLICT (instrument, interval, time_ms) DO UPDATE SET open = excluded.open, \
       high = excluded.high, low = excluded.low, close = excluded.close, volume = excluded.volume";

const SAVE_SYNC: &str = "INSERT INTO market_syncs (instrument, interval, synced_at) \
     VALUES (?1, ?2, ?3) \
     ON CONFLICT (instrument, interval) DO UPDATE SET synced_at = excluded.synced_at";

/// Pauses the sync records of delisted markets and resumes those listed again, of the markets in
/// `?1`, a JSON array of `[id, listed]`.
const PAUSE_SYNCS: &str = "UPDATE market_syncs \
     SET paused = NOT json_extract(market.value, '$[1]') \
     FROM json_each(?1) AS market \
     WHERE instrument = json_extract(market.value, '$[0]') \
       AND paused = json_extract(market.value, '$[1]')";

/// Expired candles of interval `?1`. The instrument list lets each market's part be found by
/// the primary key rather than by reading the whole table.
const DELETE_CANDLES: &str = "DELETE FROM market_candles \
     WHERE instrument IN (SELECT id FROM market_instruments) AND interval = ?1 AND time_ms < ?2";

#[async_trait]
impl MarketStore for D1Store {
    async fn state(&self) -> StoreResult<MarketState> {
        // Migration 0002 stores the row.
        let row = self
            .first::<MarketStateRow>("market_state", sql::MARKET_STATE, Vec::new())
            .await?
            .ok_or(StoreError)?;
        Ok(MarketState {
            catalog: CatalogVersion::from_stored(row.catalog)?,
            complete: row.complete.as_deref().and_then(HistoryMode::parse),
        })
    }

    async fn set_complete(&self, mode: HistoryMode, catalog: CatalogVersion) -> StoreResult<()> {
        self.changes(
            "market_complete",
            "UPDATE market_state SET complete = ?1 WHERE id = 1 AND catalog = ?2",
            vec![text(mode.label()), number(catalog)],
        )
        .await
        .map(drop)
    }

    async fn recheck(&self) -> StoreResult<()> {
        self.changes(
            "market_recheck",
            "UPDATE market_state SET complete = NULL WHERE id = 1",
            Vec::new(),
        )
        .await
        .map(drop)
    }

    async fn due_syncs(
        &self,
        intervals: &[(Interval, Timestamp)],
        limit: u32,
    ) -> StoreResult<Vec<DueCopy>> {
        let statements = intervals
            .iter()
            .map(|(interval, before)| {
                (
                    sql::DUE_SYNCS,
                    vec![text(interval.label()), time(*before), number(limit)],
                )
            })
            .collect();
        let results = self.batch("market_due_syncs", statements).await?;
        let mut due = Vec::new();
        for ((interval, _), rows) in intervals.iter().zip(results) {
            for row in rows
                .results::<DueSyncRow>()
                .map_err(failed("market_due_syncs"))?
            {
                due.push(DueCopy {
                    synced_at: Some(Timestamp::from_unix_ms(row.synced_at)),
                    record: row.instrument.into_record()?,
                    interval: *interval,
                });
            }
        }
        Ok(due)
    }

    async fn instruments(&self) -> StoreResult<Vec<StoredInstrument>> {
        self.all::<MarketInstrumentRow>("market_instruments", sql::MARKET_INSTRUMENTS, Vec::new())
            .await?
            .into_iter()
            .map(MarketInstrumentRow::into_record)
            .collect()
    }

    async fn save_instruments(
        &self,
        records: &[StoredInstrument],
        gained: bool,
    ) -> StoreResult<()> {
        if records.is_empty() {
            return Ok(());
        }
        let mut statements: Vec<_> = records
            .iter()
            .map(|record| {
                let instrument = &record.instrument;
                (
                    SAVE_INSTRUMENT,
                    vec![
                        text(instrument.id.as_str()),
                        text(&record.coin),
                        text(&instrument.base),
                        text(&instrument.name),
                        text(&instrument.quote),
                        text(instrument.kind.as_str()),
                        number(instrument.price_decimals),
                        text(&instrument.venue),
                        number(record.position),
                        number(i64::from(record.listed)),
                        time(record.listed_at),
                        optional_time(record.low_volume_since),
                        optional_time(record.delisted_at),
                    ],
                )
            })
            .collect();
        let listed: serde_json::Value = records
            .iter()
            .map(|record| serde_json::json!([record.instrument.id.as_str(), record.listed]))
            .collect();
        statements.push((PAUSE_SYNCS, vec![text(&listed.to_string())]));
        statements.push((
            "UPDATE market_state SET catalog = catalog + 1, \
               complete = CASE WHEN ?1 THEN NULL ELSE complete END \
             WHERE id = 1",
            vec![number(i64::from(gained))],
        ));
        self.batch("save_market_instruments", statements).await?;
        Ok(())
    }

    async fn candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        start: Timestamp,
        end: Timestamp,
        limit: u32,
    ) -> StoreResult<Vec<Candle>> {
        let mut rows = self
            .all::<CandleRow>(
                "market_candles",
                "SELECT time_ms, open, high, low, close, volume FROM market_candles \
                 WHERE instrument = ?1 AND interval = ?2 AND time_ms BETWEEN ?3 AND ?4 \
                 ORDER BY time_ms DESC LIMIT ?5",
                vec![
                    text(id.as_str()),
                    text(interval.label()),
                    time(start),
                    time(end),
                    number(limit),
                ],
            )
            .await?;
        rows.reverse();
        Ok(rows
            .into_iter()
            .map(|row| Candle {
                time_ms: Timestamp::from_unix_ms(row.time_ms),
                open: row.open,
                high: row.high,
                low: row.low,
                close: row.close,
                volume: row.volume,
            })
            .collect())
    }

    async fn syncs(&self) -> StoreResult<Vec<SyncRecord>> {
        self.all::<SyncRow>(
            "market_syncs",
            "SELECT instrument, interval, synced_at FROM market_syncs",
            Vec::new(),
        )
        .await?
        .into_iter()
        .map(|row| {
            Ok(SyncRecord {
                instrument: stored(&row.instrument, InstrumentId::parse)?,
                interval: stored(&row.interval, Interval::parse)?,
                synced_at: Timestamp::from_unix_ms(row.synced_at),
            })
        })
        .collect()
    }

    async fn save_candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        candles: &[Candle],
        synced_at: Timestamp,
    ) -> StoreResult<()> {
        let pair = || vec![text(id.as_str()), text(interval.label())];
        let mut statements = Vec::new();
        if !candles.is_empty() {
            let rows: Vec<serde_json::Value> = candles
                .iter()
                .map(|candle| {
                    serde_json::json!([
                        candle.time_ms.unix_ms(),
                        candle.open,
                        candle.high,
                        candle.low,
                        candle.close,
                        candle.volume
                    ])
                })
                .collect();
            let mut values = pair();
            values.push(text(&serde_json::Value::Array(rows).to_string()));
            statements.push((SAVE_CANDLES, values));
        }
        let mut values = pair();
        values.push(time(synced_at));
        statements.push((SAVE_SYNC, values));
        self.batch("save_market_candles", statements).await?;
        Ok(())
    }

    async fn delete_candles(&self, interval: Interval, before: Timestamp) -> StoreResult<()> {
        self.changes(
            "delete_market_candles",
            DELETE_CANDLES,
            vec![text(interval.label()), time(before)],
        )
        .await?;
        Ok(())
    }
}
