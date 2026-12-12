//! Cloudflare Worker entry point: the fetch and scheduled events, and the choice of adapters and
//! providers from configuration. The adapters are its modules: D1 storage (stored market data in
//! its own database), R2 picture storage, Resend delivery and Hyperliquid.

mod d1;
mod feed;
mod hyperliquid;
mod openrouter;
mod pictures;
mod resend;

use std::{cell::OnceCell, sync::Arc, time::Duration};

use futures_util::future::{BoxFuture, FutureExt, LocalBoxFuture};
use tower_service::Service;
use worker::{
    Context, Delay, Env, HttpRequest, ScheduleContext, ScheduledEvent, event,
    send::{IntoSendFuture, SendWrapper},
};

use self::{
    d1::{D1Store, RowsWritten},
    feed::WorkerFeed,
    hyperliquid::WorkerHyperliquid,
    openrouter::WorkerOpenRouter,
    pictures::{R2Pictures, WebPictures},
    resend::ResendMailer,
};
use crate::{
    AppState, Services,
    ai::{self, ModelProvider},
    alerts::{self, AlertServices},
    auth::{self, password::PASSWORDS_ENABLED},
    avatar::store::PictureStore,
    budget::{self, Database, Job, Ledger, MeteredPictures, WriteBudgetStore},
    chat::{self, ChatServices, ChatSimulation},
    clock::{Clock, SystemClock, Timer, Timestamp},
    config::{
        self, Config, ConfigError, DATABASE_BINDING, EmailDelivery, MARKET_DATABASE_BINDING,
        MarketProvider, NewsProvider, PICTURES_BINDING, Provider, Providers, Setting,
    },
    config::{EconomicCalendarProvider, MeetingsProvider, PositioningProvider},
    intelligence::{
        self, IntelligenceServices, Pipeline,
        economic::{self, EconomicServices, feed::BIQUOTE, store::EconomicStore},
        fetch::SourceTransport,
        funding::{self, store::FundingStore},
        meetings::{self, page::MeetingSource, store::MeetingStore},
        model::ModelStages,
        positioning::{self, report::ReportSource, store::PositioningStore},
        slots::{self, MarketSlot},
        source::{FeedSource, INVESTINGLIVE, SIMULATED},
        stats::{self, store::StatsStore},
        store::NewsStore,
    },
    mail::{LogMailer, Mailer},
    market::{
        MarketData,
        history::{self, Expiry, HistoryMode, MarketStore},
        hyperliquid::HyperliquidMarket,
    },
    mock::{
        assistant::MockAssistant,
        chat::{MockChat, spam::Moderation},
        economic::MockEconomicCalendar,
        market::MockMarket,
        meetings::MockPages,
        models::MockModels,
        news::MockFeed,
        positioning::MockReports,
        prices::DemoPrices,
        venue::{LocalVenue, MockVenue},
    },
    notifications::{self, store::NotificationStore},
    router,
    store::StoreResult,
    telemetry,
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

/// Every scheduled run is one job (`budget::Job::scheduled`), in its own invocation so one job's
/// CPU time or panic never stops another: the alerts each minute, the market ingester each minute
/// except the minutes the context sources take (`intelligence::slots`), news every five minutes
/// and the daily cleanup. A job runs only while its switches are off and its ledgers are within
/// their daily write budget, and adds what D1 reported it wrote to each ledger: its stores are
/// metered, one meter a database for this invocation alone.
#[event(scheduled)]
async fn scheduled(event: ScheduledEvent, env: Env, _context: ScheduleContext) {
    telemetry::init_worker();
    let scheduled = Timestamp::from_unix_ms(event.schedule() as i64);
    let cron = event.cron();
    let Some(job) = Job::scheduled(&cron, scheduled.minute()) else {
        tracing::error!(cron, "scheduled_cron_unknown");
        return;
    };
    // Without the ledgers' store nothing is counted, so nothing runs.
    let Some(budget) = write_budget(&env) else {
        tracing::error!(job = job.name(), "write_budget_unconfigured");
        return;
    };
    let setting = |name: &str| env.var(name).ok().map(|value| value.to_string());
    if !budget::may_run(job, setting, &*budget, SystemClock.now()).await {
        return;
    }
    let databases = Databases::metered(job, &budget);
    run_job(job, scheduled, &env, &databases, &*budget).await;
    databases.flush(SystemClock.now()).await;
}

/// How a handler opens its databases. A scheduled job's stores share one meter a database, so its
/// ledgers count the rows D1 reports written, indexes included, during the run and at its end; a
/// fetch's are unmetered.
enum Databases {
    /// What a fetch, and the state an isolate keeps for them, opens: people's own writes, which no
    /// ledger counts (docs/plans/tech-debt.md). The ledgers' own store opens it too.
    Unmetered,
    /// What a scheduled job opens, one meter a database.
    Metered {
        account: RowsWritten,
        market: RowsWritten,
    },
}

impl Databases {
    /// Meters `job`'s writes to each database under its ledger for it (`Job::ledger`).
    fn metered(job: Job, budget: &Arc<dyn WriteBudgetStore>) -> Self {
        let meter = |database| RowsWritten::new(job, database, budget.clone());
        Self::Metered {
            account: meter(Database::Account),
            market: meter(Database::Market),
        }
    }

    /// Adds what the meters counted since their last flush to their ledgers.
    async fn flush(&self, now: Timestamp) {
        if let Self::Metered { account, market } = self {
            account.flush(now).await;
            market.flush(now).await;
        }
    }

    /// Opens `database` from its binding.
    fn open(&self, env: &Env, database: Database) -> worker::Result<D1Store> {
        let bound = env.d1(binding(database))?;
        Ok(match self {
            Self::Unmetered => D1Store::new(bound),
            Self::Metered { account, market } => D1Store::metered(
                bound,
                match database {
                    Database::Account => account,
                    Database::Market => market,
                }
                .clone(),
            ),
        })
    }

    /// The account database, `dexera`.
    fn account(&self, env: &Env) -> Option<D1Store> {
        self.open(env, Database::Account).ok()
    }

    /// The market database, `dexera-market`.
    fn market(&self, env: &Env) -> worker::Result<D1Store> {
        self.open(env, Database::Market)
    }
}

/// The Worker binding of `database`.
const fn binding(database: Database) -> &'static str {
    match database {
        Database::Account => DATABASE_BINDING,
        Database::Market => MARKET_DATABASE_BINDING,
    }
}

/// Runs `job` over `databases`, whose meters count what it writes. The cleanup reads `budget`
/// between its steps.
async fn run_job(
    job: Job,
    scheduled: Timestamp,
    env: &Env,
    databases: &Databases,
    budget: &dyn WriteBudgetStore,
) {
    match job {
        Job::News => {
            let Some(news) = news_source(env, databases) else {
                return;
            };
            // One instant for the run: the allowance is paced and settled on the same day, even
            // when the run ends after midnight.
            let now = SystemClock.now();
            let models = model_stages(env, budget, now).await;
            intelligence::ingest::run(
                news.descriptor,
                &*news.transport,
                &*news.store,
                &Pipeline::deterministic().with_models(models.clone()),
                now,
            )
            .await;
            if let Some(models) = models {
                ai::allowance::settle(budget, now, models.allowance()).await;
            }
        }
        Job::Positioning => {
            let MarketSlot::Positioning(family) = slots::market_slot(scheduled.minute()) else {
                return;
            };
            let Some(source) = positioning_source(env, databases) else {
                return;
            };
            positioning::ingest::run(
                ReportSource::of(family),
                &*source.transport,
                &*source.store,
                SystemClock.now(),
            )
            .await;
        }
        Job::Statistics => {
            let clock: Arc<dyn Clock> = Arc::new(SystemClock);
            let (Some(market), Some(store)) = (
                configured_market(env, databases, clock.clone(), Arc::new(WorkerTimer)),
                stats_store(env, databases),
            ) else {
                return;
            };
            stats::ingest::run(&*market, &*store, clock.now()).await;
        }
        Job::Funding => {
            let clock: Arc<dyn Clock> = Arc::new(SystemClock);
            let (Some(market), Some(store)) = (
                configured_market(env, databases, clock.clone(), Arc::new(WorkerTimer)),
                funding_store(env, databases),
            ) else {
                return;
            };
            funding::ingest::run(&*market, &*store, clock.now()).await;
        }
        Job::Meetings => {
            let MarketSlot::Meetings(bank) = slots::market_slot(scheduled.minute()) else {
                return;
            };
            let (Some(source), Some(page)) =
                (meetings_source(env, databases), MeetingSource::of(bank))
            else {
                return;
            };
            meetings::ingest::run(page, &*source.transport, &*source.store, SystemClock.now())
                .await;
        }
        Job::EconomicCalendar => {
            let Some(source) = economic_source(env, databases) else {
                return;
            };
            economic::ingest::run(
                source.feed,
                &*source.transport,
                &*source.store,
                SystemClock.now(),
            )
            .await;
        }
        Job::WalletHistory => {
            let (Some(services), Some(store)) =
                (wallet_services(env, databases), databases.account(env))
            else {
                return;
            };
            if store
                .backfill_wallet(&services, SystemClock.now())
                .await
                .is_err()
            {
                tracing::warn!("wallet_history_backfill_pending");
            }
        }
        Job::MarketSync => {
            let Some(market) = stored_hyperliquid(env, databases) else {
                return;
            };
            // An invalid setting falls back to the mode that writes least.
            let mode = config::market_history(|setting| setting_value(env, setting))
                .unwrap_or_else(|error| {
                    tracing::error!(%error, "market_history_invalid");
                    HistoryMode::Lean
                });
            let report = market.sync(mode).await;
            if !report.delisted.is_empty()
                && let Some(alerts) = alert_services(env, databases)
                && alerts::notify_delisted(&*alerts.store, &report.delisted, SystemClock.now())
                    .await
                    .is_err()
            {
                tracing::error!("alert_delisting_notice_failed");
            }
        }
        Job::Alerts => {
            let clock: Arc<dyn Clock> = Arc::new(SystemClock);
            let (Some(alerts), Some(market)) = (
                alert_services(env, databases),
                configured_market(env, databases, clock.clone(), Arc::new(WorkerTimer)),
            ) else {
                tracing::error!("alert_job_unconfigured");
                return;
            };
            if alerts::job::run(&*alerts.store, &*market, scheduled, clock.now())
                .await
                .is_err()
            {
                tracing::error!("alert_job_failed");
            }
        }
        Job::Cleanup => cleanup(env, databases, budget).await,
    }
}

/// Whether the cleanup may go on: what it deleted so far is on its ledger, and the ledger is
/// within the day's budget. What is left waits for the next day's run.
async fn cleanup_within(databases: &Databases, budget: &dyn WriteBudgetStore) -> bool {
    let now = SystemClock.now();
    databases.flush(now).await;
    let within = budget::within(Ledger::CleanupRows, budget, now).await;
    if !within {
        tracing::warn!(ledger = Ledger::CleanupRows.name(), "cleanup_over_budget");
    }
    within
}

/// One step of the cleanup: the event it logs once done, the one it logs on failure, and the
/// deletes, None when what it cleans is not configured.
type CleanupStep<'a> = (
    &'static str,
    &'static str,
    LocalBoxFuture<'a, Option<StoreResult<()>>>,
);

/// The daily cleanup: expired candles, stories, positioning weeks and stale account rows. Its
/// services are built over `databases`, not the isolate's, so its deletes are metered. It deletes
/// candles a chunk at a time and reads its ledger between chunks and steps, stopping at the day's
/// budget.
async fn cleanup(env: &Env, databases: &Databases, budget: &dyn WriteBudgetStore) {
    if !expire_candles(env, databases, budget).await {
        return;
    }
    let now = SystemClock.now();
    let steps: [CleanupStep<'_>; 7] = [
        (
            "expired_news_deleted",
            "news_cleanup_failed",
            async move {
                let store = news_store(env, databases)?;
                Some(store.expire(now - intelligence::RETENTION).await)
            }
            .boxed_local(),
        ),
        (
            "expired_positioning_deleted",
            "positioning_cleanup_failed",
            async move {
                let store = positioning_store(env, databases)?;
                Some(store.expire((now - positioning::KEPT).date()).await)
            }
            .boxed_local(),
        ),
        (
            "expired_economic_events_deleted",
            "economic_cleanup_failed",
            async move {
                let store = economic_store(env, databases)?;
                Some(store.expire(now - economic::ingest::RETENTION).await)
            }
            .boxed_local(),
        ),
        (
            "stale_auth_rows_deleted",
            "stale_auth_cleanup_failed",
            async move {
                match services_from(env, databases) {
                    Ok(services) => Some(auth::delete_stale(&services).await),
                    Err(error) => {
                        tracing::error!(reason = %error, "api_unconfigured");
                        None
                    }
                }
            }
            .boxed_local(),
        ),
        (
            "stale_chat_rows_deleted",
            "stale_chat_cleanup_failed",
            async move { Some(chat::delete_stale(&chat_services(env, databases)?, now).await) }
                .boxed_local(),
        ),
        (
            "stale_wallet_challenges_deleted",
            "stale_wallet_challenge_cleanup_failed",
            async move {
                let wallets = wallet_services(env, databases)?;
                Some(wallets::delete_stale(&*wallets.store, now).await)
            }
            .boxed_local(),
        ),
        (
            "stale_notifications_deleted",
            "stale_notification_cleanup_failed",
            async move {
                let store = notification_store(env, databases)?;
                Some(notifications::delete_stale(&store, now).await)
            }
            .boxed_local(),
        ),
    ];
    for (done, failed, step) in steps {
        if !cleanup_within(databases, budget).await {
            return;
        }
        match step.await {
            Some(Ok(())) => tracing::info!("{done}"),
            Some(Err(_)) => tracing::error!("{failed}"),
            None => {}
        }
    }
}

/// Deletes expired candles a chunk at a time until none are left, and returns whether the
/// cleanup may go on: false once its ledger is spent.
async fn expire_candles(env: &Env, databases: &Databases, budget: &dyn WriteBudgetStore) -> bool {
    let Some(store) = market_store(env, databases) else {
        return true;
    };
    loop {
        match history::expire(&*store, SystemClock.now(), budget::CLEANUP_CHUNK).await {
            Ok(Expiry::Done) => {
                tracing::info!("expired_market_candles_deleted");
                return true;
            }
            Ok(Expiry::Pending) => {
                if !cleanup_within(databases, budget).await {
                    return false;
                }
            }
            Err(_) => {
                tracing::error!("market_candle_cleanup_failed");
                return true;
            }
        }
    }
}

/// The budget ledgers' counts, in the account database.
fn write_budget(env: &Env) -> Option<Arc<dyn WriteBudgetStore>> {
    Some(Arc::new(Databases::Unmetered.account(env)?))
}

/// Stored market data, in its own D1 database. Without the binding, market data is read from
/// the provider alone.
fn market_store(env: &Env, databases: &Databases) -> Option<Arc<dyn MarketStore>> {
    match databases.market(env) {
        Ok(store) => Some(Arc::new(store)),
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
fn market_database(env: &Env, databases: &Databases) -> Option<Arc<D1Store>> {
    Some(Arc::new(databases.market(env).ok()?))
}

fn news_store(env: &Env, databases: &Databases) -> Option<Arc<dyn NewsStore>> {
    Some(market_database(env, databases)?)
}

fn positioning_store(env: &Env, databases: &Databases) -> Option<Arc<dyn PositioningStore>> {
    Some(market_database(env, databases)?)
}

fn stats_store(env: &Env, databases: &Databases) -> Option<Arc<dyn StatsStore>> {
    Some(market_database(env, databases)?)
}

fn funding_store(env: &Env, databases: &Databases) -> Option<Arc<dyn FundingStore>> {
    Some(market_database(env, databases)?)
}

fn economic_store(env: &Env, databases: &Databases) -> Option<Arc<dyn EconomicStore>> {
    Some(market_database(env, databases)?)
}

/// The configured economic calendar source: feed descriptor, transport and D1 store.
struct EconomicSource {
    feed: &'static economic::feed::EconomicFeed,
    transport: Arc<dyn SourceTransport>,
    store: Arc<dyn EconomicStore>,
}

/// The configured economic calendar source; None without `ECONOMIC_CALENDAR` or the market
/// database.
fn economic_source(env: &Env, databases: &Databases) -> Option<EconomicSource> {
    let provider =
        match EconomicCalendarProvider::from_settings(|setting| setting_value(env, setting)) {
            Ok(provider) => provider?,
            Err(error) => {
                tracing::error!(reason = %error, "economic_calendar_unconfigured");
                return None;
            }
        };
    let transport: Arc<dyn SourceTransport> = match provider {
        EconomicCalendarProvider::Biquote => Arc::new(WorkerFeed),
        EconomicCalendarProvider::Mock => {
            Arc::new(MockEconomicCalendar::new(Arc::new(SystemClock)))
        }
    };
    let store = economic_store(env, databases)?;
    Some(EconomicSource {
        feed: &BIQUOTE,
        transport,
        store,
    })
}

/// The configured meeting pages: how to fetch them and where they are stored.
struct MeetingsSource {
    transport: Arc<dyn SourceTransport>,
    store: Arc<dyn MeetingStore>,
}

/// The configured meeting source; None without `MEETINGS` or the market database.
fn meetings_source(env: &Env, databases: &Databases) -> Option<MeetingsSource> {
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
    let store: Arc<dyn MeetingStore> = market_database(env, databases)?;
    Some(MeetingsSource { transport, store })
}

/// The configured positioning reports: how to fetch them and where they are stored.
struct PositioningSource {
    transport: Arc<dyn SourceTransport>,
    store: Arc<dyn PositioningStore>,
}

/// The configured positioning source; None without `POSITIONING` or the market database.
fn positioning_source(env: &Env, databases: &Databases) -> Option<PositioningSource> {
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
        store: positioning_store(env, databases)?,
    })
}

/// A configured news source, how to fetch it and where it is stored.
struct NewsSource {
    descriptor: &'static FeedSource,
    transport: Arc<dyn SourceTransport>,
    store: Arc<dyn NewsStore>,
}

/// The configured news source; None without `NEWS` or the market database.
fn news_source(env: &Env, databases: &Databases) -> Option<NewsSource> {
    let provider = match NewsProvider::from_settings(|setting| setting_value(env, setting)) {
        Ok(provider) => provider?,
        Err(error) => {
            tracing::error!(reason = %error, "news_unconfigured");
            return None;
        }
    };
    let store = news_store(env, databases)?;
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

/// The model-backed stages of one run (ADR 0029), with what is left of the day's model calls.
/// None, so every stage is deterministic, while `AI_MODELS` is unset or invalid, or the kill
/// switch is on.
async fn model_stages(
    env: &Env,
    budget: &dyn WriteBudgetStore,
    now: Timestamp,
) -> Option<Arc<ModelStages>> {
    let config = match config::ai_models(|setting| setting_value(env, setting)) {
        Ok(config) => config?,
        Err(error) => {
            tracing::error!(reason = %error, "models_unconfigured");
            return None;
        }
    };
    let switch = env
        .var(ai::PAUSE_MODELS)
        .ok()
        .map(|value| value.to_string());
    if budget::switched_on(switch.as_deref()) {
        tracing::info!(switch = ai::PAUSE_MODELS, "models_paused");
        return None;
    }
    let provider: Arc<dyn ModelProvider> = match config.provider {
        config::AiProvider::OpenRouter { api_key } => Arc::new(WorkerOpenRouter { api_key }),
        config::AiProvider::Mock => Arc::new(MockModels),
    };
    let allowance = ai::allowance::open(budget, now, config.daily_calls).await;
    Some(Arc::new(ModelStages::new(provider, Arc::new(allowance))))
}

/// Hyperliquid over the stored market data, when it is the configured provider and the store is
/// bound: what the ingester needs.
fn stored_hyperliquid(env: &Env, databases: &Databases) -> Option<HyperliquidMarket> {
    let providers = Providers::from_settings(|setting| setting_value(env, setting));
    if !matches!(providers.market, Ok(Some(MarketProvider::Hyperliquid))) {
        return None;
    }
    Some(hyperliquid_market(
        env,
        databases,
        Arc::new(SystemClock),
        Arc::new(WorkerTimer),
    ))
}

fn hyperliquid_market(
    env: &Env,
    databases: &Databases,
    clock: Arc<dyn Clock>,
    timer: Arc<dyn Timer>,
) -> HyperliquidMarket {
    let market = HyperliquidMarket::new(Arc::new(WorkerHyperliquid), clock, timer);
    match market_store(env, databases) {
        Some(store) => market.with_store(store),
        None => market,
    }
}

/// Chat over the same D1 database as auth, paced by Worker timers.
fn chat_services(env: &Env, databases: &Databases) -> Option<ChatServices> {
    let store = Arc::new(databases.account(env)?);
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
fn alert_services(env: &Env, databases: &Databases) -> Option<AlertServices> {
    let store = databases.account(env)?;
    Some(AlertServices {
        store: Arc::new(store),
    })
}

/// Linked wallets over the same D1 database, for the site people sign on.
fn wallet_services(env: &Env, databases: &Databases) -> Option<WalletServices> {
    let store = databases.account(env)?;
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
        store: Arc::new(store),
        site,
        venue: venue.map(|venue| match local {
            true => Arc::new(LocalVenue::new(Arc::new(SystemClock), venue)) as _,
            false => venue,
        }),
    })
}

/// The notifications alerts and chat write, over the same D1 database.
fn notification_store(env: &Env, databases: &Databases) -> Option<Arc<dyn NotificationStore>> {
    Some(Arc::new(databases.account(env)?))
}

/// The chat simulation over the same D1 database, writing pictures to R2 and quoting `prices`.
/// Local only, as `Providers` checks.
fn chat_simulation(
    env: &Env,
    services: &Services,
    pictures: Option<Arc<dyn PictureStore>>,
    prices: Arc<DemoPrices>,
) -> Option<Arc<dyn ChatSimulation>> {
    let store = Arc::new(Databases::Unmetered.account(env)?);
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
        cell.get_or_init(|| services_from(env, &Databases::Unmetered).map(Arc::new))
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
    databases: &Databases,
    clock: Arc<dyn Clock>,
    timer: Arc<dyn Timer>,
) -> Option<Arc<dyn MarketData>> {
    match Providers::from_settings(|setting| setting_value(env, setting)).market {
        Ok(Some(MarketProvider::Hyperliquid)) => {
            Some(Arc::new(hyperliquid_market(env, databases, clock, timer)))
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
    let market = configured_market(env, &Databases::Unmetered, clock.clone(), timer.clone());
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
            if let Some(mut chat) = chat_services(env, &Databases::Unmetered) {
                chat.simulation = simulation;
                state = state.with_chat(chat);
            }
            if let Some(alerts) = alert_services(env, &Databases::Unmetered) {
                state = state.with_alerts(alerts);
            }
            if let Some(store) = notification_store(env, &Databases::Unmetered) {
                state = state.with_notifications(store);
            }
            if let Some(store) = Databases::Unmetered.account(env) {
                state = state.with_watchlists(WatchlistServices {
                    store: Arc::new(store),
                    timer: timer.clone(),
                });
            }
            if let Some(wallets) = wallet_services(env, &Databases::Unmetered).map(Arc::new) {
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
    if let Some(news) = news_source(env, &Databases::Unmetered) {
        intelligence = intelligence.with_news(news.store);
    }
    if let Some(positioning) = positioning_source(env, &Databases::Unmetered) {
        intelligence = intelligence.with_positioning(positioning.store);
    }
    if market.is_some()
        && let Some(store) = stats_store(env, &Databases::Unmetered)
    {
        intelligence = intelligence.with_stats(store);
    }
    if market.is_some()
        && let Some(store) = funding_store(env, &Databases::Unmetered)
    {
        intelligence = intelligence.with_funding(store);
    }
    if let Some(source) = meetings_source(env, &Databases::Unmetered) {
        intelligence = intelligence.with_meetings(source.store);
    }
    if let Some(source) = economic_source(env, &Databases::Unmetered) {
        intelligence = intelligence.with_economic(EconomicServices::new(
            source.store,
            Some(source.transport),
            Some(source.feed),
        ));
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

fn services_from(env: &Env, databases: &Databases) -> Result<Services, ConfigError> {
    let config = Config::from_settings(|setting| setting_value(env, setting))?;
    let store = databases
        .open(env, Database::Account)
        .map_err(|_| ConfigError::Binding(DATABASE_BINDING))?;
    let mailer: Arc<dyn Mailer> = match config.delivery {
        EmailDelivery::Resend { api_key, from } => Arc::new(ResendMailer { api_key, from }),
        EmailDelivery::Log => Arc::new(LogMailer),
    };
    Ok(Services {
        store: Arc::new(store),
        mailer,
        clock: Arc::new(SystemClock),
        secret: config.secret,
        passwords: PASSWORDS_ENABLED,
    })
}
