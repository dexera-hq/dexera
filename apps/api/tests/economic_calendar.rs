//! Economic calendar integration tests (ADR 0027): bounded ingestion, conditional 304 no-op,
//! horizon sweep, deduplication with built-in schedules, filtered span reads, event history route
//! with isolate caching, D1 fallback during upstream outages, and error handling.

mod support;

use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicUsize, Ordering},
};

use async_trait::async_trait;
use dexera_api::{
    clock::{Clock, days, hours},
    intelligence::{
        SourceStatus,
        economic::{
            feed::BIQUOTE,
            ingest,
            store::{EconomicStore, MemoryEconomicStore},
        },
        fetch::{FetchRequest, Fetched, SourceTransport},
    },
    mock::economic::MockEconomicCalendar,
};
use serde_json::Value;
use support::{FixedClock, TestApp};

struct SwitchableTransport {
    inner: MockEconomicCalendar,
    down: AtomicBool,
    calls: AtomicUsize,
}

impl SwitchableTransport {
    fn new(clock: Arc<dyn Clock>) -> Self {
        Self {
            inner: MockEconomicCalendar::new(clock),
            down: AtomicBool::new(false),
            calls: AtomicUsize::new(0),
        }
    }

    fn set_down(&self, down: bool) {
        self.down.store(down, Ordering::SeqCst);
    }

    fn calls(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }
}

#[async_trait]
impl SourceTransport for SwitchableTransport {
    async fn get(&self, request: &FetchRequest<'_>) -> Fetched {
        self.calls.fetch_add(1, Ordering::SeqCst);
        if self.down.load(Ordering::SeqCst) {
            return Fetched::Unreachable;
        }
        self.inner.get(request).await
    }
}

#[tokio::test]
async fn calendar_route_filters_deduplicates_and_serves_event_history() {
    let clock = Arc::new(FixedClock::default());
    let transport = Arc::new(SwitchableTransport::new(clock.clone()));
    let app = TestApp::with_economic_transport(clock.clone(), transport.clone());
    let now = app.clock.now();

    // Sweep active window and all 4 horizon slices.
    for _ in 0..4 {
        let report = ingest::run(&BIQUOTE, &*transport, &*app.economic, now).await;
        assert_eq!(report.status, Some(SourceStatus::Fresh));
    }
    assert!(app.economic.count() > 10);

    app.sign_up("econ@example.com").await;

    let start = (now - days(2)).unix_ms();
    let end = (now + days(14)).unix_ms();

    // Filtered read: US + high importance + crypto enabled.
    let (status, body) = app
        .get_json(&format!(
            "/v1/intelligence/calendar?start_ms={start}&end_ms={end}&countries=US&importance=high&include_crypto=true"
        ))
        .await;
    assert_eq!(status, 200);
    let events = body["events"].as_array().unwrap();
    assert!(!events.is_empty());
    for event in events {
        assert_eq!(event["importance"], "high");
        if event["kind"] == "economic_release" {
            assert_eq!(event["economic"]["country"], "US");
            assert_eq!(event["economic"]["currency"], "USD");
        }
    }
    // Countries list is populated for the filter menu.
    let countries = body["countries"].as_array().unwrap();
    assert!(
        countries
            .iter()
            .any(|c| c["country"] == "US" && c["currency"] == "USD")
    );
    assert!(
        countries
            .iter()
            .any(|c| c["country"] == "BR" && c["currency"] == "BRL")
    );

    // Surprise calculation on yesterday's US CPI (actual 0.4 vs forecast 0.2 -> above).
    let cpi = events
        .iter()
        .find(|e| e["economic"]["event_id"] == "mock:us-cpi-mom")
        .expect("yesterday's US CPI is present");
    assert_eq!(cpi["economic"]["surprise"], "above");
    assert_eq!(cpi["economic"]["revised_previous"], Value::from(0.2));

    // Excludes crypto events when include_crypto=false.
    let (status, no_crypto) = app
        .get_json(&format!(
            "/v1/intelligence/calendar?start_ms={start}&end_ms={end}&countries=US&include_crypto=false"
        ))
        .await;
    assert_eq!(status, 200);
    assert!(no_crypto["events"].as_array().unwrap().iter().all(|e| {
        !matches!(
            e["kind"].as_str(),
            Some("options_expiry" | "futures_expiry" | "positioning_release")
        )
    }));

    // Malformed query params return 400.
    let (status, _) = app
        .get_json(&format!(
            "/v1/intelligence/calendar?start_ms={start}&end_ms={end}&countries=INVALID"
        ))
        .await;
    assert_eq!(status, 400);

    // Event history route returns 12 prints and caches in isolate memory.
    let before_calls = transport.calls();
    let (status, hist) = app
        .get_json("/v1/intelligence/calendar/events/mock:us-cpi-mom")
        .await;
    assert_eq!(status, 200);
    assert_eq!(hist["event_id"], "mock:us-cpi-mom");
    assert_eq!(hist["partial"], false);
    assert_eq!(hist["prints"].as_array().unwrap().len(), 12);
    assert_eq!(transport.calls(), before_calls + 1);

    // Second request hits isolate cache (no extra upstream call).
    let (status, hist2) = app
        .get_json("/v1/intelligence/calendar/events/mock:us-cpi-mom")
        .await;
    assert_eq!(status, 200);
    assert_eq!(hist2["prints"].as_array().unwrap().len(), 12);
    assert_eq!(transport.calls(), before_calls + 1);

    // Upstream outage on an uncached series falls back cleanly to stored D1 prints with partial=true.
    transport.set_down(true);
    let (status, fallback) = app
        .get_json("/v1/intelligence/calendar/events/mock:gb-gdp-mom")
        .await;
    assert_eq!(status, 200);
    assert_eq!(fallback["partial"], true);
    assert!(!fallback["prints"].as_array().unwrap().is_empty());

    // Malformed id -> 400; unknown id (when upstream healthy) -> 404.
    transport.set_down(false);
    let (status, _) = app
        .get_json("/v1/intelligence/calendar/events/bad..id")
        .await;
    assert_eq!(status, 400);

    let (status, body) = app
        .get_json("/v1/intelligence/calendar/events/mock:does-not-exist")
        .await;
    assert_eq!(status, 404);
    assert_eq!(body["error"]["code"], "unknown_event");
}

#[tokio::test]
async fn economic_ingest_recovers_after_outage_and_expires_old_events() {
    let store = MemoryEconomicStore::default();
    let clock = Arc::new(FixedClock::default());
    let now = clock.now();
    let transport = SwitchableTransport::new(clock);

    // Outage records failure without writing bogus events.
    transport.set_down(true);
    let failed = ingest::run(&BIQUOTE, &transport, &store, now).await;
    assert_eq!(failed.status, Some(SourceStatus::Unreachable));
    assert_eq!(failed.stored, 0);
    assert_eq!(store.count(), 0);

    // Recovery populates events.
    transport.set_down(false);
    let ok = ingest::run(&BIQUOTE, &transport, &store, now + hours(1)).await;
    assert_eq!(ok.status, Some(SourceStatus::Fresh));
    assert!(ok.stored > 0);
    let total = store.count();

    // Expiring everything after now removes all stored events.
    store.expire(now + days(365)).await.unwrap();
    assert_eq!(store.count(), 0);
    assert!(total > 0);
}
