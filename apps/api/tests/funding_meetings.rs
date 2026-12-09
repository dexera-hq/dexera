//! Funding history and the banks' meetings (ADR 0020, phase three): the funding runs (bounded
//! requests, a gradual backfill to 90 days, every bad settlement left out, the stored rates kept
//! through an outage), the meeting runs (read once a day, kept through a page that is down,
//! malformed or empty), the routes, the calendar's bank decisions and the outlook's lean with its
//! weighted factors. Every figure here is made up.

mod support;

use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use async_trait::async_trait;
use dexera_api::{
    clock::{Clock, Timestamp},
    intelligence::{
        SourceId, SourceStatus,
        fetch::{Fetched, Validators},
        funding::{self, KEPT_HOURS, ingest::FundingReport, store::FundingStore},
        lexicon::TRACKED,
        meetings::{
            self, CentralBank,
            ingest::MeetingReport,
            page::{BOJ, ECB, MeetingSource},
            store::MeetingStore,
        },
        store::SourceStore,
    },
    market::{
        Candle, DataSource, FundingPage, FundingPoint, Instrument, InstrumentId, Interval,
        MarketData, MarketUpdate, ProviderError, Ticker,
    },
    mock::{market::MockMarket, meetings::MockPages},
};
use support::{ScriptedFeed, SteppingTimer, TestApp};

/// How the wrapped market answers funding requests.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Working,
    /// Every request fails.
    Down,
    /// Each page adds a settlement out of range, one not a number and one ahead of now.
    Dirty,
}

/// The market mock, counting its funding and candle requests, answering funding as `mode` says.
struct Funding {
    inner: MockMarket,
    mode: Mutex<Mode>,
    requests: AtomicUsize,
}

impl Funding {
    fn new(app: &TestApp) -> Self {
        Self {
            inner: MockMarket::new(
                app.clock.clone(),
                Arc::new(SteppingTimer(app.clock.clone())),
            ),
            mode: Mutex::new(Mode::Working),
            requests: AtomicUsize::new(0),
        }
    }

    fn set(&self, mode: Mode) {
        *self.mode.lock().unwrap() = mode;
    }

    fn take_requests(&self) -> usize {
        self.requests.swap(0, Ordering::SeqCst)
    }
}

#[async_trait]
impl MarketData for Funding {
    fn source(&self) -> DataSource {
        DataSource::Simulated
    }
    async fn instruments(&self) -> Result<Vec<Instrument>, ProviderError> {
        self.inner.instruments().await
    }
    async fn candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        before: Option<Timestamp>,
        limit: u32,
    ) -> Result<Option<Vec<Candle>>, ProviderError> {
        self.requests.fetch_add(1, Ordering::SeqCst);
        if *self.mode.lock().unwrap() == Mode::Down {
            return Err(ProviderError);
        }
        self.inner.candles(id, interval, before, limit).await
    }
    async fn ticker(&self, id: &InstrumentId) -> Result<Option<Ticker>, ProviderError> {
        self.inner.ticker(id).await
    }
    async fn funding_history(
        &self,
        id: &InstrumentId,
        start: Timestamp,
        end: Timestamp,
    ) -> Result<Option<FundingPage>, ProviderError> {
        self.requests.fetch_add(1, Ordering::SeqCst);
        let mode = *self.mode.lock().unwrap();
        if mode == Mode::Down {
            return Err(ProviderError);
        }
        let mut page = self.inner.funding_history(id, start, end).await?;
        if mode == Mode::Dirty
            && let Some(page) = page.as_mut()
            && let Some(last) = page.points.last().copied()
        {
            page.points.push(FundingPoint { rate: 0.5, ..last });
            page.points.push(FundingPoint {
                rate: f64::NAN,
                ..last
            });
            page.points.push(FundingPoint {
                time_ms: end + Duration::from_secs(3 * 60 * 60),
                rate: 0.000_01,
            });
            page.invalid += 1;
        }
        Ok(page)
    }
    fn updates(
        &self,
        id: &InstrumentId,
        interval: Interval,
    ) -> futures_util::stream::BoxStream<'static, Result<MarketUpdate, ProviderError>> {
        self.inner.updates(id, interval)
    }
}

async fn read(app: &TestApp, market: &dyn MarketData) -> FundingReport {
    funding::ingest::run(market, &*app.funding, app.clock.now()).await
}

/// Runs until the cursor comes back round to the first tracked market, as a day of slots would.
async fn round(app: &TestApp, market: &dyn MarketData) {
    for _ in 1..TRACKED.len() {
        read(app, market).await;
    }
}

fn btc() -> InstrumentId {
    InstrumentId::parse("BTC-PERP").unwrap()
}

#[tokio::test]
async fn funding_fills_in_bounded_runs_and_backfills_to_ninety_days() {
    let app = TestApp::new();
    let market = Funding::new(&app);

    // The first run reads the latest page and one page before it: three requests at most.
    let first = read(&app, &market).await;
    assert_eq!(first.instrument, Some(btc()));
    assert_eq!(first.status, Some(SourceStatus::Fresh));
    assert!(first.backfilled && first.stored);
    assert_eq!(first.read, 1_000);
    assert!(market.take_requests() <= funding::ingest::REQUESTS_PER_RUN);
    let (series, summary) = app.funding.history(&btc()).await.unwrap().unwrap();
    assert_eq!(series.rates.len(), 1_000);
    assert_eq!(summary.windows.len(), 3);
    assert_eq!(summary.window(7).unwrap().hours, 168);
    assert!(summary.price_change_7d_pct.is_some());

    // Each visit adds the new hours and 500 older ones until 90 days are held.
    for _ in 0..3 {
        round(&app, &market).await;
        app.clock.advance(Duration::from_secs(60 * 60));
        let report = read(&app, &market).await;
        assert_eq!(report.instrument, Some(btc()));
        assert!(report.status.is_some_and(SourceStatus::is_healthy));
        market.take_requests();
    }
    let (series, summary) = app.funding.history(&btc()).await.unwrap().unwrap();
    assert_eq!(series.rates.len(), KEPT_HOURS);
    assert!(series.rates.iter().all(Option::is_some));
    assert_eq!(summary.window(90).unwrap().hours, KEPT_HOURS as u32);

    // Full: the next visit asks for new hours only, and nothing earlier is kept.
    round(&app, &market).await;
    app.clock.advance(Duration::from_secs(2 * 60 * 60));
    market.take_requests();
    let full = read(&app, &market).await;
    assert!(!full.backfilled);
    assert_eq!(
        market.take_requests(),
        2,
        "new hours and the week's candles"
    );
    let (series, _) = app.funding.history(&btc()).await.unwrap().unwrap();
    assert_eq!(series.rates.len(), KEPT_HOURS);
    assert_eq!(
        series.latest().unwrap().0.unix_ms(),
        funding::hour_of(app.clock.now())
    );
}

#[tokio::test]
async fn bad_settlements_are_left_out_and_an_outage_keeps_what_was_stored() {
    let app = TestApp::new();
    let market = Funding::new(&app);
    market.set(Mode::Dirty);
    let dirty = read(&app, &market).await;
    assert_eq!(dirty.status, Some(SourceStatus::Partial));
    // Two pages, each with four rows that do not read.
    assert_eq!(dirty.invalid, 8);
    let (series, _) = app.funding.history(&btc()).await.unwrap().unwrap();
    assert!(series.is_whole(), "nothing out of range was kept");
    assert!(series.latest().unwrap().0 <= app.clock.now());

    // Down: the run is recorded as a failure and the stored rates stay.
    round(&app, &market).await;
    market.set(Mode::Down);
    app.clock.advance(Duration::from_secs(60 * 60));
    let down = read(&app, &market).await;
    assert_eq!(down.status, Some(SourceStatus::Unreachable));
    assert!(!down.stored);
    let state = app
        .funding
        .source_state(SourceId::Funding)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(state.failures, 1);
    assert_eq!(
        app.funding.history(&btc()).await.unwrap().unwrap().0,
        series
    );

    // The store fails: nothing is recorded, and the run says so.
    market.set(Mode::Working);
    app.funding.fail(true);
    let failed = read(&app, &market).await;
    assert_eq!(failed.status, None);
    app.funding.fail(false);
}

#[tokio::test]
async fn funding_routes_serve_each_market_and_mark_stale_data() {
    let app = TestApp::new();
    let market = Funding::new(&app);
    read(&app, &market).await;

    let (status, overview) = app.get_json("/v1/intelligence/funding").await;
    assert_eq!(status, 200);
    let markets = overview["markets"].as_array().unwrap();
    assert_eq!(markets.len(), 1, "only the markets read so far");
    assert_eq!(markets[0]["summary"]["instrument"], "BTC-PERP");
    assert_eq!(markets[0]["stale"], false);
    assert_eq!(markets[0]["summary"]["model"], "funding-1");

    let (status, history) = app.get_json("/v1/intelligence/funding/BTC-PERP").await;
    assert_eq!(status, 200);
    assert_eq!(history["step_ms"], 3_600_000);
    assert_eq!(history["apr_pct"].as_array().unwrap().len(), 1_000);
    for (path, code) in [
        ("/v1/intelligence/funding/ETH-PERP", "unknown_market"),
        (
            "/v1/intelligence/funding/NOTAMARKET-PERP",
            "unknown_instrument",
        ),
        ("/v1/intelligence/funding/eth", "unknown_instrument"),
    ] {
        let (status, body) = app.get_json(path).await;
        assert_eq!(
            (status, body["error"]["code"].as_str()),
            (404, Some(code)),
            "{path}"
        );
    }

    // Two days without a new settlement, as when the provider is down: stale.
    app.clock.advance(Duration::from_secs(2 * 24 * 60 * 60));
    let (_, history) = app.get_json("/v1/intelligence/funding/BTC-PERP").await;
    assert_eq!(history["stale"], true);

    app.funding.fail(true);
    app.clock.advance(Duration::from_secs(11 * 60));
    let (status, error) = app.get_json("/v1/intelligence/funding").await;
    assert_eq!(status, 503);
    assert_eq!(error["error"]["code"], "unavailable");
}

async fn run_bank(
    app: &TestApp,
    source: &MeetingSource,
    transport: &dyn dexera_api::intelligence::fetch::SourceTransport,
) -> MeetingReport {
    meetings::ingest::run(source, transport, &*app.meetings, app.clock.now()).await
}

fn page(body: &str) -> Fetched {
    Fetched::Document {
        body: body.as_bytes().to_vec(),
        validators: Validators {
            etag: Some("\"v1\"".into()),
            last_modified: None,
        },
    }
}

#[tokio::test]
async fn meetings_are_read_once_a_day_and_kept_through_failures() {
    let app = TestApp::new();
    let pages = MockPages::new(app.clock.clone());
    for source in [&ECB, &BOJ] {
        let report = run_bank(&app, source, &pages).await;
        assert_eq!(report.status, Some(SourceStatus::Fresh));
        assert!(report.stored && report.listed > 0);
        // Read: the next runs that day rest.
        let again = run_bank(&app, source, &pages).await;
        assert!(!again.fetched);
    }
    let stored = app.meetings.meetings().await.unwrap();
    assert!(
        stored
            .iter()
            .any(|meeting| meeting.bank == CentralBank::Ecb)
    );
    assert!(
        stored
            .iter()
            .any(|meeting| meeting.bank == CentralBank::Boj)
    );

    // A day later the page is down, then malformed, then empty: each is recorded, retried after
    // six hours, and the meetings stay.
    let before = stored.clone();
    app.clock.advance(Duration::from_secs(24 * 60 * 60));
    let scripted = ScriptedFeed::with([
        Fetched::Rejected(503),
        page("<html><body>Maintenance</body></html>"),
        Fetched::Oversized,
        Fetched::Unchanged,
    ]);
    for expected in [
        SourceStatus::Rejected,
        SourceStatus::Malformed,
        SourceStatus::Oversized,
    ] {
        let report = run_bank(&app, &ECB, &scripted).await;
        assert_eq!(report.status, Some(expected));
        assert!(!report.stored);
        // Not before six hours.
        assert!(!run_bank(&app, &ECB, &scripted).await.fetched);
        app.clock.advance(Duration::from_secs(6 * 60 * 60));
    }
    let state = app
        .meetings
        .source_state(SourceId::Ecb)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(state.failures, 3);
    assert_eq!(app.meetings.meetings().await.unwrap(), before);
    // Unchanged since the validators: healthy again.
    let unchanged = run_bank(&app, &ECB, &scripted).await;
    assert_eq!(unchanged.status, Some(SourceStatus::Unchanged));
    let state = app
        .meetings
        .source_state(SourceId::Ecb)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(state.failures, 0);
}

#[tokio::test]
async fn the_calendar_shows_each_banks_decisions_and_says_when_they_are_missing() {
    let app = TestApp::new();
    let pages = MockPages::new(app.clock.clone());
    run_bank(&app, &ECB, &pages).await;
    run_bank(&app, &BOJ, &pages).await;
    let start = app.clock.now().unix_ms();
    let day = 24 * 60 * 60 * 1000;
    let path = format!(
        "/v1/intelligence/calendar?start_ms={start}&end_ms={}",
        start + 92 * day
    );
    let (status, calendar) = app.get_json(&path).await;
    assert_eq!(status, 200);
    assert_eq!(calendar["partial"], false);
    let events = calendar["events"].as_array().unwrap();
    let decisions = |bank: &str| {
        events
            .iter()
            .filter(|event| event["kind"] == "rate_decision" && event["bank"] == bank)
            .count()
    };
    assert!(decisions("ecb") >= 1);
    assert!(decisions("boj") >= 1);
    let boj = events.iter().find(|event| event["bank"] == "boj").unwrap();
    assert_eq!(boj["approximate_time"], true);
    let ecb = events.iter().find(|event| event["bank"] == "ecb").unwrap();
    assert_eq!(ecb["approximate_time"], false);
    // 14:15 in Frankfurt is 13:15 UTC in winter or 12:15 in summer.
    let minute_of_day = ecb["at_ms"].as_i64().unwrap().rem_euclid(day) / 60_000;
    assert!([13 * 60 + 15, 12 * 60 + 15].contains(&minute_of_day));

    // The store fails: the rest of the calendar is served, marked partial.
    app.meetings.fail(true);
    app.clock.advance(Duration::from_secs(11 * 60));
    let (status, calendar) = app.get_json(&path).await;
    assert_eq!(status, 200);
    assert_eq!(calendar["partial"], true);
    assert!(
        calendar["events"]
            .as_array()
            .unwrap()
            .iter()
            .all(|event| event["bank"] != "ecb" && event["bank"] != "boj")
    );
}

#[tokio::test]
async fn the_outlook_leans_with_weighted_factors_including_funding() {
    let app = TestApp::new();
    let market = Funding::new(&app);
    read(&app, &market).await;
    let (status, outlook) = app.get_json("/v1/intelligence/outlook").await;
    assert_eq!(status, 200);
    assert_eq!(outlook["model"], "context-2");
    assert_eq!(outlook["sources"]["funding"], true);
    for market in outlook["markets"].as_array().unwrap() {
        let factors = market["factors"].as_array().unwrap();
        let sum: i64 = factors.iter().map(|f| f["weight"].as_i64().unwrap()).sum();
        assert_eq!(
            market["score"].as_i64().unwrap(),
            sum,
            "{}",
            market["instrument"]
        );
        let lean = market["lean"].as_str().unwrap();
        match sum {
            2.. => assert_eq!(lean, "up"),
            ..=-2 => assert_eq!(lean, "down"),
            _ => assert!(lean == "mixed" || lean == "unclear"),
        }
    }
    let bitcoin = &outlook["markets"][0];
    assert_eq!(bitcoin["instrument"], "BTC-PERP");
    assert!(bitcoin["funding"]["latest_apr_pct"].is_f64());
    assert!(
        outlook["markets"][1].get("funding").is_none(),
        "not read yet"
    );
    let _ = app.clock.now();
}
