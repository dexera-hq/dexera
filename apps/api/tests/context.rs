//! Market context beside the news (ADR 0020): the positioning runs (bounded, idempotent, nothing
//! fetched when nothing is due, and every failure recorded), the statistics runs over the market
//! mock, the calendar and the outlook that combines them, through the routes. Every figure here
//! is made up.

mod support;

use std::{
    collections::VecDeque,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use async_trait::async_trait;
use axum::{body::Body, http::Request};
use dexera_api::{
    clock::{Clock, Timestamp},
    intelligence::{
        SourceId, SourceStatus,
        fetch::{FetchRequest, Fetched, SourceTransport, Validators},
        positioning::{
            self, CotMarket, MAX_ROWS_PER_DAY,
            ingest::PositioningReport,
            report::{FINANCIAL, ROWS_PER_RUN, ReportSource},
        },
        stats::{self, ingest::StatsReport},
        store::SourceStore,
    },
    market::{Candle, Instrument, InstrumentId, Interval, MarketData, ProviderError, Ticker},
    mock::{market::MockMarket, positioning::MockReports},
};
use serde_json::Value;
use support::{SteppingTimer, TestApp};

/// Counts the fetches it passes on to `inner`.
struct Counting<T> {
    inner: T,
    fetches: AtomicUsize,
}

#[async_trait]
impl<T: SourceTransport> SourceTransport for Counting<T> {
    async fn get(&self, request: &FetchRequest<'_>) -> Fetched {
        self.fetches.fetch_add(1, Ordering::SeqCst);
        self.inner.get(request).await
    }
}

/// Answers each fetch with the next scripted reply.
struct Scripted(Mutex<VecDeque<Fetched>>);

#[async_trait]
impl SourceTransport for Scripted {
    async fn get(&self, _request: &FetchRequest<'_>) -> Fetched {
        self.0
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or(Fetched::Unreachable)
    }
}

fn reply(body: &str) -> Fetched {
    Fetched::Document {
        body: body.as_bytes().to_vec(),
        validators: Validators::default(),
    }
}

async fn ingest(
    app: &TestApp,
    source: &ReportSource,
    transport: &dyn SourceTransport,
) -> PositioningReport {
    positioning::ingest::run(source, transport, &*app.positioning, app.clock.now()).await
}

async fn get(app: &TestApp, path: &str) -> (u16, Value) {
    let token = app.session_token().await;
    app.request_json(
        Request::get(path)
            .header("authorization", format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await
}

/// Fills both families from the simulated reports, a run at a time as the slots would.
async fn fill(app: &TestApp) {
    let transport = MockReports::new(app.clock.clone());
    for source in [
        &positioning::report::FINANCIAL,
        &positioning::report::COMMODITIES,
    ] {
        for _ in 0..40 {
            let report = ingest(app, source, &transport).await;
            if !report.fetched {
                break;
            }
            // A new UTC day gives the next runs room again.
            app.clock.advance(Duration::from_secs(6 * 60 * 60));
        }
    }
}

#[tokio::test]
async fn positioning_fills_in_bounded_runs_then_rests_until_the_next_report() {
    let app = TestApp::new();
    let transport = Counting {
        inner: MockReports::new(app.clock.clone()),
        fetches: AtomicUsize::new(0),
    };
    let first = ingest(&app, &FINANCIAL, &transport).await;
    assert_eq!(first.status, Some(SourceStatus::Fresh));
    assert!(first.stored > 0 && first.stored <= ROWS_PER_RUN as usize);
    let state = app
        .positioning
        .source_state(SourceId::CftcFinancial)
        .await
        .unwrap()
        .unwrap();
    assert!(state.cursor.is_some());
    assert_eq!(state.day_items as usize, first.stored);

    // Runs go on until the day's cap; nothing is stored past it.
    let mut stored = first.stored;
    loop {
        let report = ingest(&app, &FINANCIAL, &transport).await;
        if !report.fetched {
            break;
        }
        stored += report.stored;
    }
    assert!(stored <= MAX_ROWS_PER_DAY as usize, "{stored}");

    // Over the next days it catches up, then stops fetching.
    for _ in 0..10 {
        app.clock.advance(Duration::from_secs(24 * 60 * 60));
        for _ in 0..10 {
            if !ingest(&app, &FINANCIAL, &transport).await.fetched {
                break;
            }
        }
    }
    let fetches = transport.fetches.load(Ordering::SeqCst);
    let rows = app.positioning.len();
    let resting = ingest(&app, &FINANCIAL, &transport).await;
    assert!(!resting.fetched, "nothing is due until the next release");
    assert_eq!(resting.status, None);
    assert_eq!(transport.fetches.load(Ordering::SeqCst), fetches);
    assert_eq!(app.positioning.len(), rows);

    // A week later the next report is due and read once; reading it again changes nothing.
    app.clock.advance(Duration::from_secs(7 * 24 * 60 * 60));
    let next = ingest(&app, &FINANCIAL, &transport).await;
    assert!(next.fetched);
    assert_eq!(next.stored, 9, "a row per financial market");
    assert!(!ingest(&app, &FINANCIAL, &transport).await.fetched);
    assert_eq!(app.positioning.len(), rows + 9);
}

/// Answers every fetch with an empty page: the report is not out yet.
struct NothingNew;

#[async_trait]
impl SourceTransport for NothingNew {
    async fn get(&self, _request: &FetchRequest<'_>) -> Fetched {
        reply("[]")
    }
}

#[tokio::test]
async fn a_late_report_is_asked_for_less_often() {
    let app = TestApp::new();
    fill(&app).await;
    let transport = Counting {
        inner: NothingNew,
        fetches: AtomicUsize::new(0),
    };
    // Hourly runs until the next report is due and the first one asks for it.
    let mut hours = 0;
    while transport.fetches.load(Ordering::SeqCst) == 0 {
        app.clock.advance(Duration::from_secs(60 * 60));
        ingest(&app, &FINANCIAL, &transport).await;
        hours += 1;
        assert!(hours <= 8 * 24, "the next report never came due");
    }
    // Three days late, as over a long weekend: hourly for the first hours, then every six.
    for _ in 0..72 {
        app.clock.advance(Duration::from_secs(60 * 60));
        ingest(&app, &FINANCIAL, &transport).await;
    }
    let fetches = transport.fetches.load(Ordering::SeqCst);
    assert!((10..=20).contains(&fetches), "{fetches}");
}

#[tokio::test]
async fn positioning_failures_are_recorded_and_recover() {
    let app = TestApp::new();
    let good = r#"[{"report_date_as_yyyy_mm_dd":"2026-11-24T00:00:00.000","cftc_contract_market_code":"133741","open_interest_all":"100","dealer_positions_long_all":"1","dealer_positions_short_all":"2","asset_mgr_positions_long":"3","asset_mgr_positions_short":"4","lev_money_positions_long":"50","lev_money_positions_short":"20","other_rept_positions_long":"5","other_rept_positions_short":"6","nonrept_positions_long_all":"7","nonrept_positions_short_all":"8"}"#;
    let partial = format!(
        "{},{{\"report_date_as_yyyy_mm_dd\":\"2026-11-24T00:00:00.000\",\"cftc_contract_market_code\":\"146021\",\"open_interest_all\":\"lots\"}}]",
        good.trim_end_matches(']')
    );
    let transport = Scripted(Mutex::new(VecDeque::from([
        Fetched::Unreachable,
        Fetched::Rejected(503),
        reply("<html>maintenance</html>"),
        reply(r#"{"error":"busy"}"#),
        Fetched::Oversized,
        reply(&partial),
    ])));
    let expected = [
        SourceStatus::Unreachable,
        SourceStatus::Rejected,
        SourceStatus::Malformed,
        SourceStatus::Malformed,
        SourceStatus::Oversized,
    ];
    for (failures, status) in expected.iter().enumerate() {
        let report = ingest(&app, &FINANCIAL, &transport).await;
        assert_eq!(report.status, Some(*status));
        assert_eq!(report.stored, 0);
        let state = app
            .positioning
            .source_state(SourceId::CftcFinancial)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(state.failures as usize, failures + 1);
        assert!(state.cursor.is_none());
    }
    // Partial data: the good row is kept, the bad one counted, and the failures reset.
    let report = ingest(&app, &FINANCIAL, &transport).await;
    assert_eq!(report.status, Some(SourceStatus::Partial));
    assert_eq!((report.stored, report.invalid), (1, 1));
    let state = app
        .positioning
        .source_state(SourceId::CftcFinancial)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(state.failures, 0);
    assert_eq!(state.cursor.as_deref(), Some("2026-11-24"));

    // A store outage records nothing and the next run tries again.
    app.positioning.fail(true);
    assert_eq!(ingest(&app, &FINANCIAL, &transport).await.status, None);
    app.positioning.fail(false);
}

#[tokio::test]
async fn positioning_routes_place_each_market_and_say_when_it_is_stale() {
    let app = TestApp::new();
    let (status, empty) = get(&app, "/v1/intelligence/positioning").await;
    assert_eq!(status, 200);
    assert_eq!(empty["markets"].as_array().unwrap().len(), 0);
    let (status, _) = get(&app, "/v1/intelligence/positioning/bitcoin").await;
    assert_eq!(status, 404, "nothing stored yet");

    fill(&app).await;
    // The isolate's copy is read again after its ten minutes.
    app.clock.advance(Duration::from_secs(11 * 60));
    let (status, overview) = get(&app, "/v1/intelligence/positioning").await;
    assert_eq!(status, 200);
    let markets = overview["markets"].as_array().unwrap();
    assert_eq!(markets.len(), CotMarket::ALL.len());
    let bitcoin = &markets[0];
    assert_eq!(bitcoin["market"], "bitcoin");
    assert_eq!(bitcoin["instrument"], "BTC-PERP");
    assert_eq!(bitcoin["speculators"], "leveraged_funds");
    assert_eq!(bitcoin["stale"], false);
    assert_eq!(bitcoin["weeks"], 156);
    assert!(bitcoin["percentile"].as_u64().unwrap() <= 100);
    let gold = markets
        .iter()
        .find(|market| market["market"] == "gold")
        .unwrap();
    assert_eq!(gold["speculators"], "managed_money");
    assert_eq!(gold["instrument"], "PAXG-PERP");

    let (status, history) = get(&app, "/v1/intelligence/positioning/bitcoin").await;
    assert_eq!(status, 200);
    let weeks = history["weeks"].as_array().unwrap();
    assert!(weeks.len() >= 156);
    assert_eq!(weeks[0]["groups"].as_array().unwrap().len(), 5);
    assert!(weeks[0]["groups"][0].get("change").is_none());
    assert!(weeks[1]["groups"][0]["change"].is_i64());
    let (status, _) = get(&app, "/v1/intelligence/positioning/dogecoin").await;
    assert_eq!(status, 404);

    // As of three weeks ago: the reports released by then, as they stood.
    let latest = bitcoin["report_date_ms"].as_i64().unwrap();
    let as_of = app.clock.now().unix_ms() - 21 * 24 * 60 * 60 * 1000;
    let (status, earlier) = get(
        &app,
        &format!("/v1/intelligence/positioning?as_of_ms={as_of}"),
    )
    .await;
    assert_eq!(status, 200);
    let earlier_date = earlier["markets"][0]["report_date_ms"].as_i64().unwrap();
    assert!(
        earlier_date < latest && earlier_date <= as_of,
        "{earlier_date} {latest}"
    );
    assert_eq!(earlier["markets"][0]["stale"], false);
    let (status, history) = get(
        &app,
        &format!("/v1/intelligence/positioning/bitcoin?as_of_ms={as_of}"),
    )
    .await;
    assert_eq!(status, 200);
    assert_eq!(history["summary"]["report_date_ms"], earlier_date);
    let last = history["weeks"].as_array().unwrap().last().unwrap();
    assert_eq!(last["report_date_ms"], earlier_date);
    // Later than now reads now; a malformed moment is refused.
    let future = app.clock.now().unix_ms() + 1_000_000;
    let (_, now_read) = get(
        &app,
        &format!("/v1/intelligence/positioning?as_of_ms={future}"),
    )
    .await;
    assert_eq!(now_read["markets"][0]["report_date_ms"], latest);
    let (status, _) = get(&app, "/v1/intelligence/positioning?as_of_ms=soon").await;
    assert_eq!(status, 400);

    // Three weeks without a report, as when the source is down: what is shown is stale.
    app.clock.advance(Duration::from_secs(21 * 24 * 60 * 60));
    let (_, overview) = get(&app, "/v1/intelligence/positioning").await;
    assert_eq!(overview["markets"][0]["stale"], true);

    app.positioning.fail(true);
    app.clock.advance(Duration::from_secs(11 * 60));
    let (status, error) = get(&app, "/v1/intelligence/positioning").await;
    assert_eq!(status, 503);
    assert_eq!(error["error"]["code"], "unavailable");
}

/// A market provider that is down.
struct Down;

#[async_trait]
impl MarketData for Down {
    fn source(&self) -> dexera_api::market::DataSource {
        dexera_api::market::DataSource::Simulated
    }
    async fn instruments(&self) -> Result<Vec<Instrument>, ProviderError> {
        Err(ProviderError)
    }
    async fn candles(
        &self,
        _id: &InstrumentId,
        _interval: Interval,
        _before: Option<Timestamp>,
        _limit: u32,
    ) -> Result<Option<Vec<Candle>>, ProviderError> {
        Err(ProviderError)
    }
    async fn ticker(&self, _id: &InstrumentId) -> Result<Option<Ticker>, ProviderError> {
        Err(ProviderError)
    }
    fn updates(
        &self,
        _id: &InstrumentId,
        _interval: Interval,
    ) -> futures_util::stream::BoxStream<
        'static,
        Result<dexera_api::market::MarketUpdate, ProviderError>,
    > {
        Box::pin(futures_util::stream::empty())
    }
}

async fn compute(app: &TestApp, market: &dyn MarketData) -> StatsReport {
    stats::ingest::run(market, &*app.stats, app.clock.now()).await
}

#[tokio::test]
async fn statistics_are_computed_a_market_a_run_and_survive_an_outage() {
    let app = TestApp::new();
    let market = MockMarket::new(
        app.clock.clone(),
        Arc::new(SteppingTimer(app.clock.clone())),
    );
    let btc = InstrumentId::parse("BTC-PERP").unwrap();
    let eth = InstrumentId::parse("ETH-PERP").unwrap();

    let first = compute(&app, &market).await;
    assert_eq!(first.instrument.as_ref(), Some(&btc));
    assert_eq!(first.status, Some(SourceStatus::Fresh));
    assert!(first.stored);
    let second = compute(&app, &market).await;
    assert_eq!(second.instrument.as_ref(), Some(&eth));
    let stored = app.stats.get(&eth).unwrap();
    assert!(stored.is_whole());
    assert!(app.stats.get(&btc).unwrap().is_whole());

    // The provider is down: the next market keeps nothing new, the run is recorded and the
    // cursor moves on, and what was computed before stays.
    let down = compute(&app, &Down).await;
    assert_eq!(down.status, Some(SourceStatus::Unreachable));
    assert!(!down.stored);
    let state = app
        .stats
        .source_state(SourceId::Candles)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(state.failures, 1);
    assert_eq!(state.cursor.as_deref(), Some("2"));
    assert!(app.stats.get(&btc).is_some());

    let (status, body) = get(&app, "/v1/intelligence/seasonality/ETH-PERP").await;
    assert_eq!(status, 200);
    assert_eq!(body["months"].as_array().unwrap().len(), 12);
    assert_eq!(body["hours"].as_array().unwrap().len(), 24);
    assert_eq!(body["curve"].as_array().unwrap().len(), 53);
    assert_eq!(body["model"], "stats-1");
    // A tracked market not computed yet is missing, which the page words as not worked out; one
    // Dexera does not track is not a market here at all.
    for (path, code) in [
        ("/v1/intelligence/seasonality/SOL-PERP", "unknown_market"),
        (
            "/v1/intelligence/seasonality/NOTAMARKET-PERP",
            "unknown_instrument",
        ),
        ("/v1/intelligence/seasonality/btc", "unknown_instrument"),
    ] {
        let (status, body) = get(&app, path).await;
        assert_eq!(
            (status, body["error"]["code"].as_str()),
            (404, Some(code)),
            "{path}"
        );
    }
}

#[tokio::test]
async fn the_calendar_lists_a_bounded_span() {
    let app = TestApp::new();
    let start = app.clock.now().unix_ms();
    let day = 24 * 60 * 60 * 1000;
    let (status, page) = get(
        &app,
        &format!(
            "/v1/intelligence/calendar?start_ms={start}&end_ms={}",
            start + 31 * day
        ),
    )
    .await;
    assert_eq!(status, 200);
    let events = page["events"].as_array().unwrap();
    assert!(!events.is_empty(), "every month has an expiry");
    assert!(
        events
            .windows(2)
            .all(|pair| pair[0]["at_ms"].as_i64() <= pair[1]["at_ms"].as_i64())
    );
    for query in [
        format!("start_ms={start}&end_ms={start}"),
        format!("start_ms={start}&end_ms={}", start + 93 * day),
        format!("start_ms={start}"),
        "start_ms=1&end_ms=2&what=3".to_owned(),
    ] {
        let (status, _) = get(&app, &format!("/v1/intelligence/calendar?{query}")).await;
        assert_eq!(status, 400, "{query}");
    }
}

#[tokio::test]
async fn the_outlook_combines_every_source_per_market() {
    let app = TestApp::new();
    let market = MockMarket::new(
        app.clock.clone(),
        Arc::new(SteppingTimer(app.clock.clone())),
    );
    compute(&app, &market).await;
    fill(&app).await;
    let (status, outlook) = get(&app, "/v1/intelligence/outlook").await;
    assert_eq!(status, 200);
    assert_eq!(outlook["model"], "context-1");
    assert_eq!(outlook["sources"]["news"], true);
    assert_eq!(outlook["sources"]["positioning"], true);
    let markets = outlook["markets"].as_array().unwrap();
    assert_eq!(
        markets.len(),
        dexera_api::intelligence::lexicon::TRACKED.len()
    );
    let max = outlook["max_confidence"].as_u64().unwrap();
    assert!(
        markets
            .iter()
            .all(|market| market["confidence"].as_u64().unwrap() <= max)
    );
    let bitcoin = &markets[0];
    assert_eq!(bitcoin["instrument"], "BTC-PERP");
    assert_eq!(bitcoin["positioning"]["market"], "bitcoin");
    assert!(bitcoin["seasonality"]["month"].is_u64());
    // Markets no futures market stands for have no positioning.
    let doge = markets
        .iter()
        .find(|market| market["instrument"] == "DOGE-PERP")
        .unwrap();
    assert!(doge.get("positioning").is_none());
    assert!(doge.get("seasonality").is_none(), "not computed yet");
}
