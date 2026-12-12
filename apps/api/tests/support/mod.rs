#![allow(dead_code)]

pub mod person;

use std::{
    collections::VecDeque,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};

use async_trait::async_trait;
use axum::{
    Router,
    body::Body,
    http::{Request, Response},
};
use dexera_api::{
    AppState, Services,
    alerts::{AlertServices, job, store::MemoryAlertStore},
    avatar::store::MemoryPictureStore,
    chat::{ChatServices, store::MemoryChatStore},
    clock::{Clock, Timer, Timestamp},
    config::AuthSecret,
    intelligence::{
        IntelligenceServices,
        economic::{EconomicServices, feed::BIQUOTE, store::MemoryEconomicStore},
        fetch::{FetchRequest, Fetched, SourceTransport, Validators},
        funding::store::MemoryFundingStore,
        meetings::store::MemoryMeetingStore,
        positioning::store::MemoryPositioningStore,
        stats::store::MemoryStatsStore,
        store::MemoryNewsStore,
    },
    mail::{Email, MailError, Mailer},
    market::{
        Candle, DataSource, Instrument, InstrumentId, InstrumentKind, Interval, MarketData,
        MarketUpdate, ProviderError, Quotes, Ticker, logo::LogoImage,
    },
    mock::{
        assistant::MockAssistant,
        chat::{MockChat, PictureSource, spam::Moderation},
        market::MockMarket,
        prices::DemoPrices,
        venue::{LocalVenue, MockVenue},
    },
    notifications::store::MemoryNotificationStore,
    router,
    store::{MemoryStore, StoreError},
    wallets::{
        WalletServices,
        ownership::{SiteOrigin, testing::TestWallet},
        store::MemoryWalletStore,
        venue::HyperliquidWallets,
    },
    watchlists::{MemoryWatchlistStore, WatchlistServices},
};
use futures_util::{
    future::BoxFuture,
    stream::{self, BoxStream},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

pub const START: Timestamp = Timestamp::from_unix_ms(1_800_000_000_000);
/// Where `TestApp` says people sign in.
pub const SITE: &str = "https://dexera.example";
/// The password every account made by `sign_up` has.
pub const PASSWORD: &str = "correct horse battery";

/// Starts at `START` and moves only when a test advances it.
#[derive(Default)]
pub struct FixedClock(AtomicU64);

impl FixedClock {
    pub fn advance(&self, duration: Duration) {
        let milliseconds = u64::try_from(duration.as_millis()).unwrap();
        self.0.fetch_add(milliseconds, Ordering::SeqCst);
    }
}

impl Clock for FixedClock {
    fn now(&self) -> Timestamp {
        START + Duration::from_millis(self.0.load(Ordering::SeqCst))
    }
}

/// Advances the clock by every requested sleep, so paced streams finish instantly and their
/// timestamps stay deterministic.
pub struct SteppingTimer(pub Arc<FixedClock>);

impl Timer for SteppingTimer {
    fn sleep(&self, duration: Duration) -> BoxFuture<'static, ()> {
        self.0.advance(duration);
        Box::pin(async {})
    }
}

#[derive(Default)]
pub struct RecordingMailer {
    pub sent: Mutex<Vec<Email>>,
    pub failing: AtomicBool,
}

impl RecordingMailer {
    /// Reads the code from the subject, as a person would from their inbox.
    pub fn last_code(&self) -> String {
        let sent = self.sent.lock().unwrap();
        let subject = &sent.last().expect("an email was sent").subject;
        subject[subject.len() - 6..].to_owned()
    }

    pub fn count(&self) -> usize {
        self.sent.lock().unwrap().len()
    }
}

#[async_trait]
impl Mailer for RecordingMailer {
    async fn send(&self, email: &Email) -> Result<(), MailError> {
        if self.failing.load(Ordering::SeqCst) {
            return Err(MailError);
        }
        self.sent.lock().unwrap().push(email.clone());
        Ok(())
    }
}

/// A one pixel PNG.
pub const PIXEL_PNG: &[u8] = &[
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x04, 0x00, 0x00, 0x00, 0xb5, 0x1c, 0x0c,
    0x02, 0x00, 0x00, 0x00, 0x0b, 0x49, 0x44, 0x41, 0x54, 0x78, 0xda, 0x63, 0x64, 0x60, 0x00, 0x00,
    0x00, 0x06, 0x00, 0x02, 0x30, 0x81, 0xd0, 0x2f, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
    0xae, 0x42, 0x60, 0x82,
];

/// Serves the pixel for every picture of a simulated person, and counts the requests.
#[derive(Default)]
pub struct PixelPictures {
    pub fetched: Mutex<Vec<String>>,
}

#[async_trait]
impl PictureSource for PixelPictures {
    async fn fetch(&self, url: &str) -> Option<Vec<u8>> {
        self.fetched.lock().unwrap().push(url.to_owned());
        Some(PIXEL_PNG.to_vec())
    }
}

/// One perpetual whose price, funding rate and open interest follow a script: each step holds
/// from its offset after `START` until the next. Alert tests drive crossings with it.
pub struct ScriptedMarket {
    clock: Arc<FixedClock>,
    steps: Mutex<Vec<(Duration, f64)>>,
    funding_steps: Mutex<Vec<(Duration, f64)>>,
    oi_steps: Mutex<Vec<(Duration, f64)>>,
    unavailable: AtomicBool,
    statistics_unavailable: AtomicBool,
    logo: Mutex<Option<LogoImage>>,
}

impl ScriptedMarket {
    pub const INSTRUMENT: &str = "BTC-PERP";
    /// Priced like `INSTRUMENT`, with a one letter symbol.
    pub const ONE_LETTER: &str = "S-PERP";
    /// A spot instrument with no perpetual metrics.
    pub const SPOT: &str = "BTC-USDC";

    pub fn new(clock: Arc<FixedClock>, price: f64) -> Self {
        Self {
            clock,
            steps: Mutex::new(vec![(Duration::ZERO, price)]),
            funding_steps: Mutex::new(vec![(Duration::ZERO, 0.0001)]),
            oi_steps: Mutex::new(vec![(Duration::ZERO, 1_000_000_000.0)]),
            unavailable: AtomicBool::new(false),
            statistics_unavailable: AtomicBool::new(false),
            logo: Mutex::new(None),
        }
    }

    pub fn set_logo(&self, logo: Option<LogoImage>) {
        *self.logo.lock().unwrap() = logo;
    }

    /// Makes every subsequent ticker or logo read fail, to exercise market data outages.
    pub fn set_unavailable(&self, unavailable: bool) {
        self.unavailable.store(unavailable, Ordering::SeqCst);
    }

    /// Makes the alert job's ticker reads fail while its prices still come, as when Hyperliquid's
    /// statistics fail and its mid prices do not.
    pub fn set_statistics_unavailable(&self, unavailable: bool) {
        self.statistics_unavailable
            .store(unavailable, Ordering::SeqCst);
    }

    /// From `at` after `START`, the price is `price`.
    pub fn set(&self, at: Duration, price: f64) {
        let mut steps = self.steps.lock().unwrap();
        steps.push((at, price));
        steps.sort_by_key(|(at, _)| *at);
    }

    /// From `at` after `START`, the hourly funding rate (ratio, e.g. `0.0001` for `0.01%`) is `rate`.
    pub fn set_funding(&self, at: Duration, rate: f64) {
        let mut steps = self.funding_steps.lock().unwrap();
        steps.push((at, rate));
        steps.sort_by_key(|(at, _)| *at);
    }

    /// From `at` after `START`, the USD open interest is `open_interest`.
    pub fn set_open_interest(&self, at: Duration, open_interest: f64) {
        let mut steps = self.oi_steps.lock().unwrap();
        steps.push((at, open_interest));
        steps.sort_by_key(|(at, _)| *at);
    }

    fn current(&self, steps: &Mutex<Vec<(Duration, f64)>>) -> f64 {
        let elapsed = START.until(self.clock.now());
        let steps = steps.lock().unwrap();
        steps
            .iter()
            .take_while(|(at, _)| *at <= elapsed)
            .last()
            .map_or(steps[0].1, |(_, value)| *value)
    }

    fn price(&self) -> f64 {
        self.current(&self.steps)
    }
}

#[async_trait]
impl MarketData for ScriptedMarket {
    fn source(&self) -> DataSource {
        DataSource::Simulated
    }

    async fn instruments(&self) -> Result<Vec<Instrument>, ProviderError> {
        Ok(vec![
            Instrument {
                id: InstrumentId::parse(Self::INSTRUMENT).unwrap(),
                base: "BTC".into(),
                name: "Bitcoin".into(),
                quote: "USDC".into(),
                kind: InstrumentKind::Perpetual,
                price_decimals: 1,
                venue: "Simulated".into(),
            },
            Instrument {
                id: InstrumentId::parse(Self::SPOT).unwrap(),
                base: "BTC".into(),
                name: "Bitcoin".into(),
                quote: "USDC".into(),
                kind: InstrumentKind::Spot,
                price_decimals: 1,
                venue: "Simulated".into(),
            },
        ])
    }

    /// Up to `limit` closed 1 minute candles before `before`, oldest first, from the script and
    /// none before it starts: their highs and lows are the prices the script held during each
    /// minute. No other interval.
    async fn candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        before: Option<Timestamp>,
        limit: u32,
    ) -> Result<Option<Vec<Candle>>, ProviderError> {
        if self.unavailable.load(Ordering::SeqCst) {
            return Err(ProviderError);
        }
        if interval != Interval::OneMinute
            || ![Self::INSTRUMENT, Self::ONE_LETTER, Self::SPOT].contains(&id.as_str())
        {
            return Ok(None);
        }
        let end = before
            .unwrap_or(self.clock.now())
            .unix_ms()
            .min(self.clock.now().unix_ms());
        let step = Interval::OneMinute.millis();
        let newest = Interval::OneMinute.open_of(end - 1);
        let steps = self.steps.lock().unwrap();
        let candle = |open: i64| {
            let (from, to) = (
                START.until(Timestamp::from_unix_ms(open)),
                START.until(Timestamp::from_unix_ms(open + step)),
            );
            let first = steps
                .iter()
                .take_while(|(at, _)| *at <= from)
                .last()
                .map_or(steps[0].1, |(_, price)| *price);
            let mut prices = vec![first];
            prices.extend(
                steps
                    .iter()
                    .filter(|(at, _)| *at > from && *at < to)
                    .map(|(_, price)| *price),
            );
            Candle {
                time_ms: Timestamp::from_unix_ms(open),
                open: first,
                high: prices.iter().copied().fold(f64::MIN, f64::max),
                low: prices.iter().copied().fold(f64::MAX, f64::min),
                close: *prices.last().unwrap(),
                volume: 1.0,
            }
        };
        let candles = (0..i64::from(limit))
            .rev()
            .map(|back| newest - back * step)
            .filter(|open| *open >= START.unix_ms())
            .map(candle)
            .collect();
        Ok(Some(candles))
    }

    async fn funding_history(
        &self,
        _id: &InstrumentId,
        _start: Timestamp,
        _end: Timestamp,
    ) -> Result<Option<dexera_api::market::FundingPage>, ProviderError> {
        Ok(None)
    }

    async fn ticker(&self, id: &InstrumentId) -> Result<Option<Ticker>, ProviderError> {
        if self.unavailable.load(Ordering::SeqCst) {
            return Err(ProviderError);
        }
        if ![Self::INSTRUMENT, Self::ONE_LETTER, Self::SPOT].contains(&id.as_str()) {
            return Ok(None);
        }
        let now = self.clock.now();
        let last = self.price();
        let perpetual = (id.as_str() != Self::SPOT).then(|| dexera_api::market::PerpetualTicker {
            mark: last,
            oracle: last,
            funding_rate: self.current(&self.funding_steps),
            next_funding_ms: Timestamp::from_unix_ms(
                Interval::OneHour.open_of(now.unix_ms()) + Interval::OneHour.millis(),
            ),
            open_interest: self.current(&self.oi_steps),
            max_leverage: Some(40),
        });
        Ok(Some(Ticker {
            time_ms: now,
            last,
            open_24h: 100.0,
            high_24h: last.max(100.0),
            low_24h: last.min(100.0),
            volume_24h: 1_000.0,
            perpetual,
        }))
    }

    async fn quotes(&self, prices: &[InstrumentId], tickers: &[InstrumentId]) -> Quotes {
        let mut quotes = Quotes::default();
        for id in prices {
            if let Ok(Some(ticker)) = self.ticker(id).await {
                quotes.prices.insert(id.clone(), ticker.last);
            }
        }
        if !self.statistics_unavailable.load(Ordering::SeqCst) {
            for id in tickers {
                if let Ok(Some(ticker)) = self.ticker(id).await {
                    quotes.tickers.insert(id.clone(), ticker);
                }
            }
        }
        quotes
    }

    async fn logo(&self, _id: &InstrumentId) -> Result<Option<LogoImage>, ProviderError> {
        if self.unavailable.load(Ordering::SeqCst) {
            return Err(ProviderError);
        }
        Ok(self.logo.lock().unwrap().clone())
    }

    fn updates(
        &self,
        _id: &InstrumentId,
        _interval: Interval,
    ) -> BoxStream<'static, Result<MarketUpdate, ProviderError>> {
        Box::pin(stream::empty())
    }
}

pub struct TestApp {
    pub router: Router,
    session: Mutex<Option<String>>,
    pub store: Arc<MemoryStore>,
    pub chat: Arc<MemoryChatStore>,
    pub alerts: Arc<MemoryAlertStore>,
    pub notifications: Arc<MemoryNotificationStore>,
    pub pictures: Arc<MemoryPictureStore>,
    pub venue: Arc<MockVenue>,
    pub wallets: Arc<MemoryWalletStore>,
    pub watchlists: Arc<MemoryWatchlistStore>,
    pub news: Arc<MemoryNewsStore>,
    pub positioning: Arc<MemoryPositioningStore>,
    pub stats: Arc<MemoryStatsStore>,
    pub funding: Arc<MemoryFundingStore>,
    pub meetings: Arc<MemoryMeetingStore>,
    pub economic: Arc<MemoryEconomicStore>,
    pub mailer: Arc<RecordingMailer>,
    pub clock: Arc<FixedClock>,
    pub market: Option<Arc<dyn MarketData>>,
}

impl TestApp {
    pub fn new() -> Self {
        Self::build(true, false, false)
    }

    /// With `ScriptedMarket` as the only provider, priced at `price` until the test moves it.
    pub fn scripted(price: f64) -> (Self, Arc<ScriptedMarket>) {
        let clock = Arc::new(FixedClock::default());
        let market = Arc::new(ScriptedMarket::new(clock.clone(), price));
        (
            Self::assemble(clock, Some(market.clone()), false, false),
            market,
        )
    }

    /// Auth and chat work, but no market data or assistant provider is configured.
    pub fn without_providers() -> Self {
        Self::build(false, false, false)
    }

    /// With the chat simulation, its pictures served by `PixelPictures`.
    pub fn simulated() -> Self {
        Self::build(true, true, false)
    }

    pub fn simulated_wallets() -> Self {
        Self::build(true, false, true)
    }

    /// With a custom `SourceTransport` for economic calendar history fetches.
    pub fn with_economic_transport(
        clock: Arc<FixedClock>,
        transport: Arc<dyn SourceTransport>,
    ) -> Self {
        let timer = Arc::new(SteppingTimer(clock.clone()));
        let market: Arc<dyn MarketData> = Arc::new(MockMarket::new(clock.clone(), timer));
        Self::assemble_with_economic(clock, Some(market), false, false, Some(transport))
    }

    fn build(providers: bool, simulated: bool, simulated_wallets: bool) -> Self {
        let clock = Arc::new(FixedClock::default());
        let timer = Arc::new(SteppingTimer(clock.clone()));
        let market: Arc<dyn MarketData> = Arc::new(MockMarket::new(clock.clone(), timer));
        Self::assemble(
            clock,
            providers.then_some(market),
            simulated,
            simulated_wallets,
        )
    }

    /// The app over memory stores. With a market, the mock assistant answers from it.
    fn assemble(
        clock: Arc<FixedClock>,
        market: Option<Arc<dyn MarketData>>,
        simulated: bool,
        simulated_wallets: bool,
    ) -> Self {
        Self::assemble_with_economic(clock, market, simulated, simulated_wallets, None)
    }

    fn assemble_with_economic(
        clock: Arc<FixedClock>,
        market: Option<Arc<dyn MarketData>>,
        simulated: bool,
        simulated_wallets: bool,
        economic_transport: Option<Arc<dyn SourceTransport>>,
    ) -> Self {
        let prices = Arc::new(DemoPrices::new(market.clone()));
        let store = Arc::new(MemoryStore::default());
        let notifications = Arc::new(MemoryNotificationStore::default());
        let chat = Arc::new(MemoryChatStore::new(store.clone(), notifications.clone()));
        let alerts = Arc::new(MemoryAlertStore::new(notifications.clone()));
        let pictures = Arc::new(MemoryPictureStore::default());
        let watchlists = Arc::new(MemoryWatchlistStore::default());
        let venue = Arc::new(MockVenue::new(clock.clone()));
        let wallets = Arc::new(MemoryWalletStore::default());
        let news = Arc::new(MemoryNewsStore::default());
        let positioning = Arc::new(MemoryPositioningStore::default());
        let stats = Arc::new(MemoryStatsStore::default());
        let funding = Arc::new(MemoryFundingStore::default());
        let meetings = Arc::new(MemoryMeetingStore::default());
        let economic = Arc::new(MemoryEconomicStore::default());
        let mailer = Arc::new(RecordingMailer::default());
        let timer = Arc::new(SteppingTimer(clock.clone()));
        let services = Arc::new(WalletServices {
            store: wallets.clone(),
            site: SiteOrigin::parse(SITE, false),
            // As in local development: the demo wallet's accounts are simulated, others are not.
            venue: Some(Arc::new(LocalVenue::new(
                clock.clone(),
                Arc::new(if simulated_wallets {
                    HyperliquidWallets::simulated(venue.clone())
                } else {
                    HyperliquidWallets::new(venue.clone())
                }),
            ))),
        });
        let mut state = AppState::ready(Services {
            store: store.clone(),
            mailer: mailer.clone(),
            clock: clock.clone(),
            secret: AuthSecret::parse(Some("test-secret-test-secret-test-secret")).unwrap(),
            // The password paths stay tested while they are off in the Worker.
            passwords: true,
        })
        .with_chat(ChatServices {
            store: chat.clone(),
            moderation: chat.clone(),
            reports: chat.clone(),
            blocks: chat.clone(),
            timer: timer.clone(),
            simulation: simulated.then(|| {
                Arc::new(MockChat::new(
                    chat.clone(),
                    chat.clone(),
                    Moderation {
                        moderation: chat.clone(),
                        reports: chat.clone(),
                        blocks: chat.clone(),
                    },
                    store.clone(),
                    Some(pictures.clone()),
                    Arc::new(PixelPictures::default()),
                    prices.clone(),
                )) as _
            }),
        })
        .with_alerts(AlertServices {
            store: alerts.clone(),
        })
        .with_notifications(notifications.clone())
        .with_pictures(pictures.clone())
        .with_watchlists(WatchlistServices {
            store: watchlists.clone(),
            timer: timer.clone(),
        })
        .with_wallets(services.clone())
        .with_intelligence(
            IntelligenceServices::new(clock.clone())
                .with_news(news.clone())
                .with_positioning(positioning.clone())
                .with_stats(stats.clone())
                .with_funding(funding.clone())
                .with_meetings(meetings.clone())
                .with_economic(EconomicServices::new(
                    economic.clone(),
                    economic_transport,
                    Some(&BIQUOTE),
                )),
        );
        if let Some(market) = market.clone() {
            state = state.with_market(market.clone()).with_assistant(Arc::new(
                MockAssistant::new(market, clock.clone(), timer).with_portfolio(Some(Arc::new(
                    dexera_api::portfolio::SimulatedWallets(services),
                ))),
            ));
        }
        let router = router(state);
        Self {
            router,
            session: Mutex::new(None),
            store,
            chat,
            alerts,
            notifications,
            pictures,
            venue,
            wallets,
            watchlists,
            news,
            positioning,
            stats,
            funding,
            meetings,
            economic,
            mailer,
            clock,
            market,
        }
    }

    /// Runs the alert job now, as the cron scheduled for this moment would.
    pub async fn run_alerts(&self) -> Result<job::Report, StoreError> {
        let market = self.market.as_deref().expect("alerts need market data");
        let now = self.clock.now();
        job::run(&*self.alerts, market, now, now).await
    }

    /// A minute passes, and the alert job runs at its end.
    pub async fn minute(&self) -> job::Report {
        self.clock.advance(Duration::from_secs(60));
        self.run_alerts().await.expect("the alerts are readable")
    }

    /// Links the wallet whose key `name` makes, reads it once, and answers its id.
    pub async fn link(&self, token: &str, name: &str) -> String {
        let wallet = TestWallet::named(name);
        let body = json!({ "address": wallet.address().checksummed(), "chain_id": 1 });
        let path = "/v1/wallets/challenges";
        let (_, challenge) = self.authorized_json("POST", path, token, Some(body)).await;
        let signature = wallet.sign(challenge["message"].as_str().unwrap());
        let body = json!({ "challenge": challenge["id"], "signature": signature, "name": name });
        let (status, linked) = self
            .authorized_json("POST", "/v1/wallets", token, Some(body))
            .await;
        assert_eq!(status, 201, "{linked}");
        let id = linked["id"].as_str().unwrap().to_owned();
        // Each first read takes a good part of the venue's budget for the minute.
        self.clock.advance(Duration::from_secs(60));
        let path = format!("/v1/wallets/{id}/sync");
        let (status, read) = self.authorized_json("POST", &path, token, None).await;
        assert_eq!(status, 200, "{read}");
        id
    }

    pub async fn send(&self, request: Request<Body>) -> Response<Body> {
        self.router.clone().oneshot(request).await.unwrap()
    }

    pub async fn post_json(&self, path: &str, body: Value) -> (u16, Value) {
        self.request_json(
            Request::post(path)
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
    }

    /// A JSON request with a bearer token, and an optional body.
    pub async fn authorized_json(
        &self,
        method: &str,
        path: &str,
        token: &str,
        body: Option<Value>,
    ) -> (u16, Value) {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header("authorization", format!("Bearer {token}"));
        let request = match body {
            Some(body) => request
                .header("content-type", "application/json")
                .body(Body::from(body.to_string())),
            None => request.body(Body::empty()),
        };
        self.request_json(request.unwrap()).await
    }

    pub async fn request_json(&self, request: Request<Body>) -> (u16, Value) {
        let response = self.send(request).await;
        let status = response.status().as_u16();
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let json = if body.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&body).unwrap()
        };
        (status, json)
    }

    /// Signs up with a code sent to the address and returns the response.
    pub async fn register(&self, email: &str, username: &str, password: &str) -> (u16, Value) {
        let (status, body) = self
            .post_json(
                "/v1/auth/email-codes",
                json!({ "email": email, "username": username }),
            )
            .await;
        if status != 202 {
            return (status, body);
        }
        self.post_json(
            "/v1/auth/accounts",
            json!({
                "email": email,
                "code": self.mailer.last_code(),
                "username": username,
                "password": password,
            }),
        )
        .await
    }

    /// Signs an existing account in with a code sent to the address and returns its token.
    pub async fn sign_in_with_code(&self, email: &str) -> String {
        let (status, _) = self
            .post_json("/v1/auth/email-codes", json!({ "email": email }))
            .await;
        assert_eq!(status, 202);
        let (status, body) = self
            .post_json(
                "/v1/auth/session",
                json!({ "email": email, "code": self.mailer.last_code() }),
            )
            .await;
        assert_eq!(status, 201, "{body}");
        body["token"].as_str().unwrap().to_owned()
    }

    /// Signs a new account up, named after the address's local part (padded to the shortest
    /// username), and returns its token.
    pub async fn sign_up(&self, email: &str) -> String {
        let local = email
            .split('@')
            .next()
            .unwrap()
            .replace(['.', '+', '-'], "_");
        let username = format!("{local:_<3}");
        let (status, body) = self.register(email, &username, PASSWORD).await;
        assert_eq!(status, 201, "{body}");
        body["token"].as_str().unwrap().to_owned()
    }

    /// One signed-in session per app, for routes that only need any account.
    /// A GET as the signed-in person.
    pub async fn get_json(&self, path: &str) -> (u16, Value) {
        let token = self.session_token().await;
        self.authorized_json("GET", path, &token, None).await
    }

    pub async fn session_token(&self) -> String {
        if let Some(token) = self.session.lock().unwrap().clone() {
            return token;
        }
        let token = self.sign_up("member@example.com").await;
        *self.session.lock().unwrap() = Some(token.clone());
        token
    }
}

/// Reads server-sent events until the stream ends or `limit` events arrived. Returns the
/// `retry:` value and the JSON of each `data:` line.
pub async fn events(response: Response<Body>, limit: usize) -> (Option<u64>, Vec<Value>) {
    let mut body = response.into_body();
    let mut buffer = String::new();
    let mut retry = None;
    let mut events = Vec::new();
    while events.len() < limit {
        let Some(frame) = body.frame().await else {
            break;
        };
        let Ok(data) = frame.unwrap().into_data() else {
            continue;
        };
        buffer.push_str(std::str::from_utf8(&data).unwrap());
        while let Some(end) = buffer.find("\n\n") {
            let block: String = buffer.drain(..end + 2).collect();
            for line in block.lines() {
                if let Some(value) = line.strip_prefix("retry: ") {
                    retry = Some(value.parse().unwrap());
                } else if let Some(json) = line.strip_prefix("data: ") {
                    events.push(serde_json::from_str(json).unwrap());
                } else {
                    assert!(line.is_empty(), "unexpected line {line:?}");
                }
            }
        }
    }
    (retry, events)
}

/// A server-sent event stream read one event at a time, so a test can act in between. Reading
/// lets the stream run on to its next event.
pub struct LiveStream {
    body: Body,
    buffer: String,
}

impl LiveStream {
    pub fn new(response: Response<Body>) -> Self {
        Self {
            body: response.into_body(),
            buffer: String::new(),
        }
    }

    /// The next event, heartbeats included; none when the stream ended.
    pub async fn next(&mut self) -> Option<Value> {
        loop {
            while let Some(end) = self.buffer.find("\n\n") {
                let block: String = self.buffer.drain(..end + 2).collect();
                if let Some(json) = block.trim().strip_prefix("data: ") {
                    return Some(serde_json::from_str(json).unwrap());
                }
            }
            let data = self.body.frame().await?.unwrap().into_data().ok()?;
            self.buffer.push_str(std::str::from_utf8(&data).unwrap());
        }
    }
}

pub async fn body_json(response: Response<Body>) -> Value {
    let body = response.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&body).unwrap()
}

/// Answers each fetch with the next scripted reply, then as unreachable, and remembers the
/// validators it was sent.
#[derive(Default)]
pub struct ScriptedFeed {
    replies: Mutex<VecDeque<Fetched>>,
    pub sent: Mutex<Vec<Validators>>,
}

impl ScriptedFeed {
    pub fn with(replies: impl IntoIterator<Item = Fetched>) -> Self {
        Self {
            replies: Mutex::new(replies.into_iter().collect()),
            sent: Mutex::default(),
        }
    }
}

#[async_trait]
impl SourceTransport for ScriptedFeed {
    async fn get(&self, request: &FetchRequest<'_>) -> Fetched {
        self.sent.lock().unwrap().push(request.validators.clone());
        self.replies
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or(Fetched::Unreachable)
    }
}
