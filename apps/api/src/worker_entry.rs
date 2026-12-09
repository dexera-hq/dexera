//! Cloudflare Worker entry point: the fetch and scheduled events, and the choice of adapters and
//! providers from configuration. The adapters are its modules: D1 storage (stored market data in
//! its own database), R2 picture storage, Resend delivery and Hyperliquid.

mod d1;
mod feed;
mod hyperliquid;
mod pictures;
mod resend;

use std::{cell::OnceCell, sync::Arc, time::Duration};

use futures_util::future::{BoxFuture, FutureExt};
use tower_service::Service;
use worker::{
    Context, Delay, Env, HttpRequest, ScheduleContext, ScheduledEvent, event,
    send::{IntoSendFuture, SendWrapper},
};

use self::{
    d1::D1Store,
    feed::WorkerFeed,
    hyperliquid::WorkerHyperliquid,
    pictures::{R2Pictures, WebPictures},
    resend::ResendMailer,
};
use crate::{
    AppState, Services,
    alerts::{self, AlertServices},
    auth::{self, password::PASSWORDS_ENABLED},
    avatar::store::PictureStore,
    budget::{self, Job, Ledger, MeteredPictures, WriteBudgetStore},
    chat::{self, ChatServices, ChatSimulation},
    clock::{Clock, SystemClock, Timer, Timestamp},
    config::{
        self, Config, ConfigError, DATABASE_BINDING, EmailDelivery, MARKET_DATABASE_BINDING,
        MarketProvider, NewsProvider, PICTURES_BINDING, Provider, Providers, Setting,
    },
    config::{MeetingsProvider, PositioningProvider},
    intelligence::{
        self, IntelligenceServices, Pipeline,
        fetch::SourceTransport,
        funding::{self, store::FundingStore},
        meetings::{self, page::MeetingSource, store::MeetingStore},
        positioning::{self, report::ReportSource, store::PositioningStore},
        slots::{self, MarketSlot},
        source::{FeedSource, INVESTINGLIVE, SIMULATED},
        stats::{self, store::StatsStore},
        store::NewsStore,
    },
    mail::{LogMailer, Mailer},
    market::{
        MarketData,
        history::{self, HistoryMode, MarketStore},
        hyperliquid::HyperliquidMarket,
    },
    mock::{
        assistant::MockAssistant,
        chat::{MockChat, spam::Moderation},
        market::MockMarket,
        meetings::MockPages,
        news::MockFeed,
        positioning::MockReports,
        prices::DemoPrices,
        venue::{LocalVenue, MockVenue},
    },
    notifications::{self, store::NotificationStore},
    router, telemetry,
    wallets::{
        self, WalletServices,
        venue::{HyperliquidWallets, WalletVenue},
    },
    watchlists::WatchlistServices,
};

#[event(fetch)]
async fn fetch(
    request: HttpRequest,
    env: Env,
    _context: Context,
) -> worker::Result<axum::http::Response<axum::body::Body>> {
    telemetry::init_worker();
    Ok(app(&env).call(request).await?)
}

/// Every scheduled run is one job (`budget::Job::scheduled`): the market ingester each minute,
/// except the minutes the context sources take (`intelligence::slots`), news every five minutes
/// and the daily cleanup, each in its own invocation. Every minute of the market cron runs the
/// alerts first (`budget::Job::every_minute`). A job runs only while its switches are off and its
/// ledgers are within their daily write budget, and adds what it wrote to the count.
#[event(scheduled)]
async fn scheduled(event: ScheduledEvent, env: Env, _context: ScheduleContext) {
    telemetry::init_worker();
    let scheduled = Timestamp::from_unix_ms(event.schedule() as i64);
    let cron = event.cron();
    let budget = write_budget(&env);
    let budget = budget.as_deref();
    let setting = |name: &str| env.var(name).ok().map(|value| value.to_string());
    let jobs = Job::every_minute(&cron)
        .into_iter()
        .chain([Job::scheduled(&cron, scheduled.minute())]);
    for job in jobs {
        if !budget::may_run(job, setting, budget, SystemClock.now()).await {
            continue;
        }
        let written = run_job(job, scheduled, &env).await;
        budget::record(job.name(), budget, SystemClock.now(), &written).await;
    }
}

/// Runs `job` and returns the rows it wrote to each database, as its report gives them.
async fn run_job(job: Job, scheduled: Timestamp, env: &Env) -> Vec<(Ledger, u64)> {
    let count = |rows: usize| u64::try_from(rows).unwrap_or(u64::MAX);
    match job {
        Job::News => {
            let Some(news) = news_source(env) else {
                return Vec::new();
            };
            let report = intelligence::ingest::run(
                news.descriptor,
                &*news.transport,
                &*news.store,
                &Pipeline::deterministic(),
                SystemClock.now(),
            )
            .await;
            // Each article at its bound, and the source's state.
            let rows = report.stored * intelligence::ingest::rows_per_article() + 1;
            vec![(Ledger::MarketRows, count(rows))]
        }
        Job::Positioning => {
            let MarketSlot::Positioning(family) = slots::market_slot(scheduled.minute()) else {
                return Vec::new();
            };
            let Some(source) = positioning_source(env) else {
                return Vec::new();
            };
            let report = positioning::ingest::run(
                ReportSource::of(family),
                &*source.transport,
                &*source.store,
                SystemClock.now(),
            )
            .await;
            // The weeks stored and the source's state.
            vec![(Ledger::MarketRows, count(report.stored + 1))]
        }
        Job::Statistics => {
            let clock: Arc<dyn Clock> = Arc::new(SystemClock);
            let (Some(market), Some(store)) = (
                configured_market(env, clock.clone(), Arc::new(WorkerTimer)),
                stats_store(env),
            ) else {
                return Vec::new();
            };
            stats::ingest::run(&*market, &*store, clock.now()).await;
            vec![(Ledger::MarketRows, count(stats::ingest::ROWS_PER_RUN))]
        }
        Job::Funding => {
            let clock: Arc<dyn Clock> = Arc::new(SystemClock);
            let (Some(market), Some(store)) = (
                configured_market(env, clock.clone(), Arc::new(WorkerTimer)),
                funding_store(env),
            ) else {
                return Vec::new();
            };
            funding::ingest::run(&*market, &*store, clock.now()).await;
            // At its bound: the reading runs' rows, whether or not they stored.
            vec![(Ledger::MarketRows, count(funding::ingest::ROWS_PER_RUN))]
        }
        Job::Meetings => {
            let MarketSlot::Meetings(bank) = slots::market_slot(scheduled.minute()) else {
                return Vec::new();
            };
            let (Some(source), Some(page)) = (meetings_source(env), MeetingSource::of(bank)) else {
                return Vec::new();
            };
            meetings::ingest::run(page, &*source.transport, &*source.store, SystemClock.now())
                .await;
            // At its bound: the reading runs' rows, whether or not they stored.
            vec![(Ledger::MarketRows, count(meetings::ingest::ROWS_PER_RUN))]
        }
        Job::WalletHistory => {
            let (Some(services), Ok(database)) = (wallet_services(env), env.d1(DATABASE_BINDING))
            else {
                return Vec::new();
            };
            let store = D1Store(SendWrapper(database));
            if store
                .backfill_wallet(&services, SystemClock.now())
                .await
                .is_err()
            {
                tracing::warn!("wallet_history_backfill_pending");
            }
            // Counted at its bound whether or not a wallet was due: an empty queue writes none.
            vec![(Ledger::AccountRows, budget::ROWS_PER_BACKFILL_STEP)]
        }
        Job::MarketSync => {
            let Some(market) = stored_hyperliquid(env) else {
                return Vec::new();
            };
            // An invalid setting falls back to the mode that writes least.
            let mode = config::market_history(|setting| setting_value(env, setting))
                .unwrap_or_else(|error| {
                    tracing::error!(%error, "market_history_invalid");
                    HistoryMode::Lean
                });
            let report = market.sync(mode).await;
            let catalog = count(report.instruments) * budget::ROWS_PER_INSTRUMENT;
            let mut written = vec![(Ledger::MarketRows, count(report.rows) + catalog)];
            if !report.delisted.is_empty()
                && let Some(alerts) = alert_services(env)
            {
                match alerts::notify_delisted(&*alerts.store, &report.delisted, SystemClock.now())
                    .await
                {
                    Ok(notices) => written.push((
                        Ledger::AccountRows,
                        u64::from(notices) * budget::ROWS_PER_NOTICE,
                    )),
                    Err(_) => tracing::error!("alert_delisting_notice_failed"),
                }
            }
            written
        }
        Job::Alerts => {
            let clock: Arc<dyn Clock> = Arc::new(SystemClock);
            let (Some(alerts), Some(market)) = (
                alert_services(env),
                configured_market(env, clock.clone(), Arc::new(WorkerTimer)),
            ) else {
                tracing::error!("alert_job_unconfigured");
                return Vec::new();
            };
            match alerts::job::run(&*alerts.store, &*market, scheduled, clock.now()).await {
                Ok(report) => vec![(Ledger::AlertRows, report.rows())],
                Err(_) => {
                    tracing::error!("alert_job_failed");
                    Vec::new()
                }
            }
        }
        Job::Cleanup => {
            cleanup(env).await;
            // Deletes depend on what aged out; no constant bounds them (docs/plans/tech-debt.md).
            Vec::new()
        }
    }
}

/// The daily cleanup: expired candles, stories, positioning weeks and stale account rows.
async fn cleanup(env: &Env) {
    if let Some(store) = market_store(env) {
        match history::expire(&*store, SystemClock.now()).await {
            Ok(()) => tracing::info!("expired_market_candles_deleted"),
            Err(_) => tracing::error!("market_candle_cleanup_failed"),
        }
    }
    if let Some(store) = news_store(env) {
        match store
            .expire(SystemClock.now() - intelligence::RETENTION)
            .await
        {
            Ok(()) => tracing::info!("expired_news_deleted"),
            Err(_) => tracing::error!("news_cleanup_failed"),
        }
    }
    if let Some(store) = positioning_store(env) {
        match store
            .expire((SystemClock.now() - positioning::KEPT).date())
            .await
        {
            Ok(()) => tracing::info!("expired_positioning_deleted"),
            Err(_) => tracing::error!("positioning_cleanup_failed"),
        }
    }
    match services(env) {
        Ok(services) => {
            match auth::delete_stale(&services).await {
                Ok(()) => tracing::info!("stale_auth_rows_deleted"),
                Err(_) => tracing::error!("stale_auth_cleanup_failed"),
            }
            if let Some(chat) = chat_services(env) {
                match chat::delete_stale(&chat, services.clock.now()).await {
                    Ok(()) => tracing::info!("stale_chat_rows_deleted"),
                    Err(_) => tracing::error!("stale_chat_cleanup_failed"),
                }
            }
            if let Some(wallets) = wallet_services(env) {
                match wallets::delete_stale(&*wallets.store, services.clock.now()).await {
                    Ok(()) => tracing::info!("stale_wallet_challenges_deleted"),
                    Err(_) => tracing::error!("stale_wallet_challenge_cleanup_failed"),
                }
            }
            if let Some(store) = notification_store(env) {
                match notifications::delete_stale(&store, services.clock.now()).await {
                    Ok(()) => tracing::info!("stale_notifications_deleted"),
                    Err(_) => tracing::error!("stale_notification_cleanup_failed"),
                }
            }
        }
        Err(error) => tracing::error!(reason = %error, "api_unconfigured"),
    }
}

/// The budget ledgers' counts, in the account database.
fn write_budget(env: &Env) -> Option<Arc<dyn WriteBudgetStore>> {
    let database = env.d1(DATABASE_BINDING).ok()?;
    Some(Arc::new(D1Store(SendWrapper(database))))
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

/// The market database, which stores news, positioning and statistics beside the market data.
fn market_database(env: &Env) -> Option<Arc<D1Store>> {
    let database = env.d1(MARKET_DATABASE_BINDING).ok()?;
    Some(Arc::new(D1Store(SendWrapper(database))))
}

fn news_store(env: &Env) -> Option<Arc<dyn NewsStore>> {
    Some(market_database(env)?)
}

fn positioning_store(env: &Env) -> Option<Arc<dyn PositioningStore>> {
    Some(market_database(env)?)
}

fn stats_store(env: &Env) -> Option<Arc<dyn StatsStore>> {
    Some(market_database(env)?)
}

fn funding_store(env: &Env) -> Option<Arc<dyn FundingStore>> {
    Some(market_database(env)?)
}

/// The configured meeting pages: how to fetch them and where they are stored.
struct MeetingsSource {
    transport: Arc<dyn SourceTransport>,
    store: Arc<dyn MeetingStore>,
}

/// The configured meeting source; None without `MEETINGS` or the market database.
fn meetings_source(env: &Env) -> Option<MeetingsSource> {
    let provider = match MeetingsProvider::from_settings(|setting| setting_value(env, setting)) {
        Ok(provider) => provider?,
        Err(error) => {
            tracing::error!(reason = %error, "meetings_unconfigured");
            return None;
        }
    };
    let transport: Arc<dyn SourceTransport> = match provider {
        MeetingsProvider::Banks => Arc::new(WorkerFeed),
        MeetingsProvider::Mock => Arc::new(MockPages::new(Arc::new(SystemClock))),
    };
    let store: Arc<dyn MeetingStore> = market_database(env)?;
    Some(MeetingsSource { transport, store })
}

/// The configured positioning reports: how to fetch them and where they are stored.
struct PositioningSource {
    transport: Arc<dyn SourceTransport>,
    store: Arc<dyn PositioningStore>,
}

/// The configured positioning source; None without `POSITIONING` or the market database.
fn positioning_source(env: &Env) -> Option<PositioningSource> {
    let provider = match PositioningProvider::from_settings(|setting| setting_value(env, setting)) {
        Ok(provider) => provider?,
        Err(error) => {
            tracing::error!(reason = %error, "positioning_unconfigured");
            return None;
        }
    };
    let transport: Arc<dyn SourceTransport> = match provider {
        PositioningProvider::Cftc => Arc::new(WorkerFeed),
        PositioningProvider::Mock => Arc::new(MockReports::new(Arc::new(SystemClock))),
    };
    Some(PositioningSource {
        transport,
        store: positioning_store(env)?,
    })
}

/// A configured news source, how to fetch it and where it is stored.
struct NewsSource {
    descriptor: &'static FeedSource,
    transport: Arc<dyn SourceTransport>,
    store: Arc<dyn NewsStore>,
}

/// The configured news source; None without `NEWS` or the market database.
fn news_source(env: &Env) -> Option<NewsSource> {
    let provider = match NewsProvider::from_settings(|setting| setting_value(env, setting)) {
        Ok(provider) => provider?,
        Err(error) => {
            tracing::error!(reason = %error, "news_unconfigured");
            return None;
        }
    };
    let store = news_store(env)?;
    let (descriptor, transport): (_, Arc<dyn SourceTransport>) = match provider {
        NewsProvider::Investinglive => (&INVESTINGLIVE, Arc::new(WorkerFeed)),
        NewsProvider::Mock => (&SIMULATED, Arc::new(MockFeed::new(Arc::new(SystemClock)))),
    };
    Some(NewsSource {
        descriptor,
        transport,
        store,
    })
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
    let store = Arc::new(D1Store(SendWrapper(env.d1(DATABASE_BINDING).ok()?)));
    Some(ChatServices {
        store: store.clone(),
        moderation: store.clone(),
        reports: store.clone(),
        blocks: store,
        timer: Arc::new(WorkerTimer),
        simulation: None,
    })
}

/// Alerts over the same D1 database as auth.
fn alert_services(env: &Env) -> Option<AlertServices> {
    let database = env.d1(DATABASE_BINDING).ok()?;
    Some(AlertServices {
        store: Arc::new(D1Store(SendWrapper(database))),
    })
}

/// Linked wallets over the same D1 database, for the site people sign on.
fn wallet_services(env: &Env) -> Option<WalletServices> {
    let database = env.d1(DATABASE_BINDING).ok()?;
    let site = config::site_origin(|setting| setting_value(env, setting)).unwrap_or_else(|error| {
        tracing::error!(reason = %error, "site_origin_unconfigured");
        None
    });
    let providers = Providers::from_settings(|setting| setting_value(env, setting));
    // Wallets are read where market data is: offline, from the simulated venue, which `Providers`
    // refuses outside local development.
    let venue: Option<Arc<dyn WalletVenue>> = match providers.market {
        Ok(Some(MarketProvider::Hyperliquid)) => Some(Arc::new(HyperliquidWallets::new(Arc::new(
            WorkerHyperliquid,
        )))),
        Ok(Some(MarketProvider::Mock)) => {
            let venue = MockVenue::new(Arc::new(SystemClock));
            Some(Arc::new(HyperliquidWallets::simulated(Arc::new(venue))))
        }
        Ok(None) | Err(_) => None,
    };
    // The demo wallet is local.
    let local = matches!(providers.portfolio, Ok(Some(_)));
    Some(WalletServices {
        store: Arc::new(D1Store(SendWrapper(database))),
        site,
        venue: venue.map(|venue| match local {
            true => Arc::new(LocalVenue::new(Arc::new(SystemClock), venue)) as _,
            false => venue,
        }),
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
        store.clone(),
        Moderation {
            moderation: store.clone(),
            reports: store.clone(),
            blocks: store,
        },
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

/// The configured market data provider, if any.
fn configured_market(
    env: &Env,
    clock: Arc<dyn Clock>,
    timer: Arc<dyn Timer>,
) -> Option<Arc<dyn MarketData>> {
    match Providers::from_settings(|setting| setting_value(env, setting)).market {
        Ok(Some(MarketProvider::Hyperliquid)) => {
            Some(Arc::new(hyperliquid_market(env, clock, timer)))
        }
        Ok(Some(MarketProvider::Mock)) => Some(Arc::new(MockMarket::new(clock, timer))),
        Ok(None) => None,
        Err(error) => {
            tracing::error!(reason = %error, "market_data_unconfigured");
            None
        }
    }
}

fn state_from(env: &Env) -> AppState {
    let providers = Providers::from_settings(|setting| setting_value(env, setting));
    let clock: Arc<dyn Clock> = Arc::new(SystemClock);
    let timer: Arc<dyn Timer> = Arc::new(WorkerTimer);
    let market = configured_market(env, clock.clone(), timer.clone());
    // The simulations' prices, read once per isolate for both of them.
    let prices = Arc::new(DemoPrices::new(market.clone()));
    let mut simulated = None;
    let mut state = match services(env) {
        // Chat, alerts, notifications and pictures need accounts, so they are configured with
        // auth.
        Ok(services) => {
            // Saves are held to their daily budget, so a flood of them stops at R2's margin.
            let pictures: Option<Arc<dyn PictureStore>> = match env.bucket(PICTURES_BINDING) {
                Ok(bucket) => write_budget(env).map(|budget| {
                    Arc::new(MeteredPictures {
                        pictures: Arc::new(R2Pictures(SendWrapper(bucket))),
                        budget,
                        now: || SystemClock.now(),
                    }) as Arc<dyn PictureStore>
                }),
                Err(_) => {
                    tracing::error!(binding = PICTURES_BINDING, "pictures_unconfigured");
                    None
                }
            };
            let simulation = match providers.chat_simulation {
                Ok(Some(Provider::Mock)) => {
                    // Offline, as with mock market data, simulated people show their initials:
                    // their pictures come from the internet.
                    let offline = matches!(providers.market, Ok(Some(MarketProvider::Mock)));
                    let pictures = pictures.clone().filter(|_| !offline);
                    chat_simulation(env, &services, pictures, prices.clone())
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
                state = state.with_watchlists(WatchlistServices {
                    store: Arc::new(D1Store(SendWrapper(database))),
                    timer: timer.clone(),
                });
            }
            if let Some(wallets) = wallet_services(env).map(Arc::new) {
                simulated = Some(Arc::new(crate::portfolio::SimulatedWallets(
                    wallets.clone(),
                )));
                state = state.with_wallets(wallets);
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
    match (providers.assistant, &market) {
        (Ok(Some(Provider::Mock)), Some(market)) => {
            state = state.with_assistant(Arc::new(
                MockAssistant::new(market.clone(), clock.clone(), timer).with_portfolio(simulated),
            ));
        }
        (Err(error), _) => tracing::error!(reason = %error, "assistant_unconfigured"),
        // Unset; `Providers` already refused an assistant without market data.
        (Ok(_), _) => {}
    }
    // The calendar needs nothing; each stored source joins where it is configured. Statistics
    // come from the market data provider's candles.
    let mut intelligence = IntelligenceServices::new(clock);
    if let Some(news) = news_source(env) {
        intelligence = intelligence.with_news(news.store);
    }
    if let Some(positioning) = positioning_source(env) {
        intelligence = intelligence.with_positioning(positioning.store);
    }
    if market.is_some()
        && let Some(store) = stats_store(env)
    {
        intelligence = intelligence.with_stats(store);
    }
    if market.is_some()
        && let Some(store) = funding_store(env)
    {
        intelligence = intelligence.with_funding(store);
    }
    if let Some(source) = meetings_source(env) {
        intelligence = intelligence.with_meetings(source.store);
    }
    state = state.with_intelligence(intelligence);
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
