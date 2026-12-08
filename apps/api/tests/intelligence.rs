//! News: the ingester's runs (bounded, idempotent, and every failure recorded) and the routes that
//! read what it stored. Every feed here is made up.

mod support;

use std::{collections::VecDeque, sync::Mutex, time::Duration};

use async_trait::async_trait;
use axum::{body::Body, http::Request};
use dexera_api::{
    clock::{Clock, DAY, Timestamp},
    intelligence::rss::format_date,
    intelligence::{
        Pipeline, SourceStatus,
        fetch::{FetchRequest, Fetched, SourceTransport, Validators},
        ingest::{self, IngestReport, MAX_ARTICLES_PER_DAY, MAX_NEW_PER_RUN},
        source::{FeedSource, INVESTINGLIVE, SIMULATED},
        store::{MemoryNewsStore, SourceStore},
    },
    mock::news::{self, FeedItem, MockFeed, story_link},
};
use serde_json::Value;
use support::TestApp;

/// Answers each fetch with the next scripted reply, and remembers the validators it was sent.
#[derive(Default)]
struct ScriptedFeed {
    replies: Mutex<VecDeque<Fetched>>,
    sent: Mutex<Vec<Validators>>,
}

impl ScriptedFeed {
    fn with(replies: impl IntoIterator<Item = Fetched>) -> Self {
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

/// A made-up story of the simulated wire, at its `slug`.
fn story<'a>(
    slug: &str,
    title: &'a str,
    section: &'a str,
    body: &'a str,
    at: Timestamp,
) -> FeedItem<'a> {
    FeedItem {
        link: story_link(slug),
        title,
        section,
        body,
        published: at,
    }
}

fn feed<'a>(stories: impl IntoIterator<Item = FeedItem<'a>>) -> Vec<u8> {
    news::feed(stories).into_bytes()
}

fn document(body: Vec<u8>, etag: &str) -> Fetched {
    Fetched::Document {
        body,
        validators: Validators {
            etag: Some(etag.to_owned()),
            last_modified: None,
        },
    }
}

async fn run(app: &TestApp, transport: &dyn SourceTransport) -> IngestReport {
    ingest::run(
        &SIMULATED,
        transport,
        &*app.news,
        &Pipeline::deterministic(),
        app.clock.now(),
    )
    .await
}

fn stories(now: Timestamp) -> Vec<FeedItem<'static>> {
    vec![
        story(
            "btc",
            "Bitcoin surges to a record high as ETF inflows jump",
            "Cryptocurrency",
            "Bitcoin rallied through the session. SECRETBODYWORD",
            now - Duration::from_secs(30 * 60),
        ),
        story(
            "fed",
            "Fed signals a rate cut as inflation cools",
            "Central Banks",
            "Powell said easing is near.",
            now - Duration::from_secs(2 * 60 * 60),
        ),
        story(
            "oil",
            "Missile attack near the strait lifts oil",
            "Commodities",
            "Crude jumped as the attack escalated the war.",
            now - Duration::from_secs(5 * 60 * 60),
        ),
    ]
}

/// Articles of the day around `now`, with `filters` such as `&limit=1`.
fn day_articles(now: Timestamp, filters: &str) -> String {
    let end = now.unix_ms() + HOUR_MS;
    format!(
        "/v1/intelligence/articles?since_ms={}&until_ms={end}{filters}",
        end - 25 * HOUR_MS
    )
}

const HOUR_MS: i64 = 60 * 60 * 1000;

/// The overview of the day up to `now`.
fn day_overview(now: Timestamp) -> String {
    let end = now.unix_ms();
    format!(
        "/v1/intelligence/overview?start_ms={}&end_ms={end}",
        end - 24 * 60 * 60 * 1000
    )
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

#[tokio::test]
async fn a_run_stores_new_stories_once_and_never_their_text() {
    let app = TestApp::new();
    let now = app.clock.now();
    let body = feed(stories(now));
    let transport = ScriptedFeed::with([document(body.clone(), "\"1\""), document(body, "\"1\"")]);

    let first = run(&app, &transport).await;
    assert_eq!(first.status, Some(SourceStatus::Fresh));
    assert_eq!((first.items, first.stored), (3, 3));
    // The same document again stores nothing.
    let second = run(&app, &transport).await;
    assert_eq!((second.stored, second.duplicates), (0, 3));
    assert_eq!(app.news.len(), 3);
    // The second fetch sent the first one's validator.
    assert_eq!(
        transport.sent.lock().unwrap()[1].etag.as_deref(),
        Some("\"1\"")
    );

    let (status, page) = get(&app, &day_articles(now, "")).await;
    assert_eq!(status, 200);
    let articles = page["articles"].as_array().unwrap();
    assert_eq!(articles.len(), 3);
    assert_eq!(
        articles[0]["headline"],
        "Bitcoin surges to a record high as ETF inflows jump"
    );
    assert_eq!(articles[0]["source"], "simulated");
    assert!(
        articles[0]["url"]
            .as_str()
            .unwrap()
            .starts_with(SIMULATED.source.home_url)
    );
    assert_eq!(articles[0]["categories"][0], "crypto");
    assert_eq!(articles[0]["impacts"][0]["instrument"], "BTC-PERP");
    assert_eq!(articles[0]["impacts"][0]["direction"], "up");
    assert_eq!(articles[0]["provenance"]["classifier"], "keywords-1");
    assert!(page.get("next").is_none());
    // The story's text is read to classify it and never kept.
    assert!(!page.to_string().contains("SECRETBODYWORD"));
    assert!(!page.to_string().contains("rallied through the session"));
}

#[tokio::test]
async fn an_unchanged_feed_costs_nothing_but_its_state() {
    let app = TestApp::new();
    let transport = ScriptedFeed::with([Fetched::Unchanged]);
    let report = run(&app, &transport).await;
    assert_eq!(report.status, Some(SourceStatus::Unchanged));
    assert_eq!(report.stored, 0);
    let state = app
        .news
        .source_state(SIMULATED.source.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(state.failures, 0);
    assert_eq!(state.checked_at, Some(app.clock.now()));
}

#[tokio::test]
async fn failures_are_recorded_and_the_next_run_recovers() {
    let app = TestApp::new();
    let now = app.clock.now();
    let transport = ScriptedFeed::with([
        Fetched::Unreachable,
        Fetched::Rejected(503),
        Fetched::Oversized,
        document(b"<rss><channel><item><title>broken".to_vec(), "\"x\""),
        document(vec![0xff, 0xfe, 0x00], "\"y\""),
        document(feed(stories(now)), "\"2\""),
    ]);
    for expected in [
        SourceStatus::Unreachable,
        SourceStatus::Rejected,
        SourceStatus::Oversized,
        SourceStatus::Malformed,
        SourceStatus::Malformed,
    ] {
        let report = run(&app, &transport).await;
        assert_eq!(report.status, Some(expected));
        assert_eq!(report.stored, 0);
    }
    let state = app
        .news
        .source_state(SIMULATED.source.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(state.failures, 5);
    // A malformed document is not remembered, so the next run reads the feed whole.
    assert_eq!(state.etag, None);

    assert_eq!(state.status, SourceStatus::Malformed);

    let report = run(&app, &transport).await;
    assert_eq!(
        (report.status, report.stored),
        (Some(SourceStatus::Fresh), 3)
    );
    let state = app
        .news
        .source_state(SIMULATED.source.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(state.failures, 0);
    assert_eq!(state.etag.as_deref(), Some("\"2\""));
}

#[tokio::test]
async fn bad_items_are_skipped_and_the_rest_kept() {
    let app = TestApp::new();
    let now = app.clock.now();
    let long = "Bitcoin ".repeat(400);
    let mut items = stories(now);
    items.push(story("old", "Old news", "News", "", now - DAY * 60));
    items.push(story("learn", "How to read a chart", "Education", "", now));
    items.push(story("long", &long, "News", "", now));
    let mut body = news::feed(items);
    // A link elsewhere, and the same story twice.
    let date = format_date(now);
    body = body.replace(
        "</channel>",
        &format!(
            "<item><title>Elsewhere</title><link>https://evil.example/a</link><pubDate>{date}</pubDate></item>\
             <item><title>Again</title><guid>{btc}</guid>\
             <link>{btc}</link><pubDate>{date}</pubDate></item></channel>",
            btc = story_link("btc"),
        ),
    );
    let transport = ScriptedFeed::with([document(body.into_bytes(), "\"3\"")]);
    let report = run(&app, &transport).await;
    assert_eq!(report.stored, 4);
    assert_eq!(report.invalid, 1);
    assert_eq!(report.skipped, 2);
    assert_eq!(report.duplicates, 1);
    assert_eq!(report.truncated, 1);
    let (_, page) = get(&app, &day_articles(now, "")).await;
    let longest = page["articles"]
        .as_array()
        .unwrap()
        .iter()
        .map(|article| article["headline"].as_str().unwrap().chars().count())
        .max()
        .unwrap();
    assert!(longest <= 200);
}

#[tokio::test]
async fn a_run_takes_the_newest_few_and_the_next_runs_the_rest() {
    let app = TestApp::new();
    let now = app.clock.now();
    let titles: Vec<String> = (0..25)
        .map(|index| format!("Bitcoin story number {index}"))
        .collect();
    let slugs: Vec<String> = (0..25).map(|index| format!("s{index}")).collect();
    let body = feed((0..25).map(|index| {
        story(
            &slugs[index],
            &titles[index],
            "Cryptocurrency",
            "",
            now - Duration::from_secs(60 * index as u64),
        )
    }));
    let transport = ScriptedFeed::with((0..3).map(|_| document(body.clone(), "\"4\"")));
    let first = run(&app, &transport).await;
    assert_eq!(
        (first.stored, first.deferred),
        (MAX_NEW_PER_RUN, 25 - MAX_NEW_PER_RUN)
    );
    // Partly stored, so the validator is not kept and the next run reads it whole.
    let state = app
        .news
        .source_state(SIMULATED.source.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(state.etag, None);
    let (_, page) = get(&app, &day_articles(now, "&limit=1")).await;
    assert_eq!(page["articles"][0]["headline"], "Bitcoin story number 0");
    run(&app, &transport).await;
    let third = run(&app, &transport).await;
    assert_eq!(third.deferred, 0);
    assert_eq!(app.news.len(), 25);
}

#[tokio::test]
async fn stories_the_rewriter_rejects_take_no_room() {
    let app = TestApp::new();
    let now = app.clock.now();
    let slugs: Vec<String> = (0..15).map(|index| format!("r{index}")).collect();
    // The three newest have headlines with nothing left to show.
    let body = feed((0..15).map(|index| {
        story(
            &slugs[index],
            if index < 3 {
                "!!!"
            } else {
                "Bitcoin moves again"
            },
            "Cryptocurrency",
            "",
            now - Duration::from_secs(60 * index as u64),
        )
    }));
    let report = run(&app, &ScriptedFeed::with([document(body, "\"9\"")])).await;
    assert_eq!(report.invalid, 3);
    assert_eq!(
        (report.stored, report.deferred),
        (MAX_NEW_PER_RUN, 12 - MAX_NEW_PER_RUN)
    );
    let state = app
        .news
        .source_state(SIMULATED.source.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(state.day_items, MAX_NEW_PER_RUN as u32);
}

#[tokio::test]
async fn a_day_stores_at_most_its_cap() {
    let store = MemoryNewsStore::default();
    let clock = Timestamp::from_unix_ms(1_800_000_000_000);
    // A feed whose ids change on every run: the cap is what stops it.
    let mut stored = 0;
    for run_index in 0..((MAX_ARTICLES_PER_DAY as usize / MAX_NEW_PER_RUN) + 5) {
        let slugs: Vec<String> = (0..MAX_NEW_PER_RUN)
            .map(|index| format!("r{run_index}-{index}"))
            .collect();
        let items = slugs
            .iter()
            .map(|slug| story(slug, "Bitcoin moves again", "Cryptocurrency", "", clock));
        let transport = ScriptedFeed::with([document(feed(items), "\"5\"")]);
        let report = ingest::run(
            &SIMULATED,
            &transport,
            &store,
            &Pipeline::deterministic(),
            clock,
        )
        .await;
        stored += report.stored;
    }
    assert_eq!(stored, MAX_ARTICLES_PER_DAY as usize);
    // The next UTC day starts a new count.
    let transport = ScriptedFeed::with([document(
        feed([story(
            "next-day",
            "Bitcoin moves again",
            "Cryptocurrency",
            "",
            clock + DAY,
        )]),
        "\"6\"",
    )]);
    let report = ingest::run(
        &SIMULATED,
        &transport,
        &store,
        &Pipeline::deterministic(),
        clock + DAY,
    )
    .await;
    assert_eq!(report.stored, 1);
}

#[tokio::test]
async fn a_store_outage_ends_the_run_and_the_routes_say_so() {
    let app = TestApp::new();
    app.news.fail(true);
    let transport = ScriptedFeed::with([document(feed(stories(app.clock.now())), "\"7\"")]);
    let report = run(&app, &transport).await;
    assert_eq!(report.status, None);
    // The feed was not even fetched: the state could not be read.
    assert!(transport.sent.lock().unwrap().is_empty());
    for path in [
        day_articles(app.clock.now(), ""),
        day_overview(app.clock.now()),
        "/v1/intelligence/articles/0123456789abcdef0123456789abcdef".to_owned(),
    ] {
        let (status, body) = get(&app, &path).await;
        assert_eq!(status, 503, "{path}");
        assert_eq!(body["error"]["code"], "unavailable");
    }
}

#[tokio::test]
async fn filters_pages_and_one_article() {
    let app = TestApp::new();
    let now = app.clock.now();
    run(
        &app,
        &ScriptedFeed::with([document(feed(stories(now)), "\"8\"")]),
    )
    .await;

    let (_, crypto) = get(&app, &day_articles(now, "&categories=crypto")).await;
    assert_eq!(crypto["articles"].as_array().unwrap().len(), 1);
    let (_, both) = get(&app, &day_articles(now, "&categories=crypto,central_banks")).await;
    assert_eq!(both["articles"].as_array().unwrap().len(), 2);
    let (_, gold) = get(&app, &day_articles(now, "&markets=PAXG-PERP")).await;
    // Easier policy and conflict both reach gold.
    assert_eq!(gold["articles"].as_array().unwrap().len(), 2);
    // A story that moves both markets is listed once.
    let (_, either) = get(&app, &day_articles(now, "&markets=PAXG-PERP,BTC-PERP")).await;
    let either = either["articles"].as_array().unwrap();
    let mut ids: Vec<_> = either.iter().map(|article| article["id"].clone()).collect();
    ids.dedup();
    assert_eq!(ids.len(), either.len());
    assert!(either.len() >= 2);
    let since = now.unix_ms() - 60 * 60 * 1000;
    let end = now.unix_ms() + HOUR_MS;
    let (_, recent) = get(
        &app,
        &format!("/v1/intelligence/articles?since_ms={since}&until_ms={end}"),
    )
    .await;
    assert_eq!(recent["articles"].as_array().unwrap().len(), 1);
    // Before the first story, and a span holding only the second.
    let (_, earlier) = get(
        &app,
        &format!(
            "/v1/intelligence/articles?since_ms={}&until_ms={since}",
            since - 24 * HOUR_MS
        ),
    )
    .await;
    assert_eq!(earlier["articles"].as_array().unwrap().len(), 2);
    let until = now.unix_ms() - 3 * 60 * 60 * 1000;
    let (_, between) = get(
        &app,
        &format!("/v1/intelligence/articles?since_ms={until}&until_ms={since}&limit=1"),
    )
    .await;
    assert_eq!(between["articles"].as_array().unwrap().len(), 1);
    assert!(between.get("next").is_none());
    let (_, none) = get(&app, &day_articles(now, "&source=investinglive")).await;
    assert!(none["articles"].as_array().unwrap().is_empty());

    let (_, first) = get(&app, &day_articles(now, "&limit=2")).await;
    assert_eq!(first["articles"].as_array().unwrap().len(), 2);
    let next = first["next"].as_str().unwrap();
    let (_, second) = get(&app, &day_articles(now, &format!("&limit=2&before={next}"))).await;
    let rest = second["articles"].as_array().unwrap();
    assert_eq!(rest.len(), 1);
    assert_eq!(
        rest[0]["headline"],
        "Missile attack near the strait lifts oil"
    );
    assert!(second.get("next").is_none());

    let id = rest[0]["id"].as_str().unwrap();
    let (status, article) = get(&app, &format!("/v1/intelligence/articles/{id}")).await;
    assert_eq!(status, 200);
    assert_eq!(article["id"], id);
    let (status, body) = get(
        &app,
        "/v1/intelligence/articles/ffffffffffffffffffffffffffffffff",
    )
    .await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (404, Some("unknown_article"))
    );
    let (status, _) = get(&app, "/v1/intelligence/articles/not-an-id").await;
    assert_eq!(status, 404);

    for bad in [
        "&limit=0",
        "&limit=51",
        "&categories=news",
        "&categories=crypto,crypto",
        "&markets=btc",
        "&markets=BTC-PERP,BTC-PERP",
        "&markets=NOTREAL-PERP",
        "&market=BTC-PERP",
        "&source=rss",
        "&before=1.zz",
        "&unknown=1",
    ] {
        let (status, _) = get(&app, &day_articles(now, bad)).await;
        assert_eq!(status, 400, "{bad}");
    }
    // A page needs a span of at most 25 hours, which bounds what it reads.
    let end = now.unix_ms();
    for bad in [
        String::new(),
        format!("?since_ms={end}"),
        format!("?until_ms={end}"),
        format!("?since_ms={end}&until_ms=soon"),
        format!("?since_ms={end}&until_ms={end}"),
        format!("?since_ms={}&until_ms={end}", end - 26 * HOUR_MS),
    ] {
        let (status, _) = get(&app, &format!("/v1/intelligence/articles{bad}")).await;
        assert_eq!(status, 400, "{bad}");
    }
}

#[tokio::test]
async fn the_overview_buckets_markets_and_topics() {
    let app = TestApp::new();
    let now = app.clock.now();
    run(
        &app,
        &ScriptedFeed::with([document(feed(stories(now)), "\"9\"")]),
    )
    .await;
    let (status, overview) = get(&app, &day_overview(now)).await;
    assert_eq!(status, 200);
    assert_eq!(overview["bucket_ms"], 3_600_000);
    let markets = overview["markets"].as_array().unwrap();
    assert_eq!(markets[0]["instrument"], "BTC-PERP");
    assert_eq!(markets[0]["buckets"].as_array().unwrap().len(), 24);
    // Named and rising, eased by policy, and weighed by conflict.
    assert_eq!(markets[0]["articles"], 3);
    assert_eq!(markets[0]["up"], 2);
    assert_eq!(markets[0]["down"], 1);
    let gold = markets
        .iter()
        .find(|market| market["instrument"] == "PAXG-PERP")
        .unwrap();
    assert_eq!(gold["up"], 2);
    let topics = overview["topics"].as_array().unwrap();
    assert_eq!(topics.len(), 9);
    let crypto = topics
        .iter()
        .find(|topic| topic["category"] == "crypto")
        .unwrap();
    assert_eq!(crypto["articles"], 1);
    // Each story counts once in its hour, however many topics it is in.
    let mentions: u64 = topics
        .iter()
        .map(|topic| topic["articles"].as_u64().unwrap())
        .sum();
    let stories: Vec<u64> = overview["stories"]
        .as_array()
        .unwrap()
        .iter()
        .map(|count| count.as_u64().unwrap())
        .collect();
    assert_eq!(stories.len(), 24);
    assert_eq!(stories.iter().sum::<u64>(), 3);
    assert!(mentions > 3, "a story here is in more than one topic");

    // The three hours holding the first two stories only.
    let end = now.unix_ms();
    let start = end - 3 * 60 * 60 * 1000;
    let (_, short) = get(
        &app,
        &format!("/v1/intelligence/overview?start_ms={start}&end_ms={end}"),
    )
    .await;
    assert_eq!(short["markets"][0]["buckets"].as_array().unwrap().len(), 3);
    assert_eq!(short["markets"][0]["articles"], 2);

    // A reader whose clock runs a little ahead still gets its new day.
    let ahead = end + 60 * 1000;
    let (status, _) = get(
        &app,
        &format!(
            "/v1/intelligence/overview?start_ms={ahead}&end_ms={}",
            ahead + HOUR_MS
        ),
    )
    .await;
    assert_eq!(status, 200);

    let day = 24 * 60 * 60 * 1000;
    let later = end + day;
    for bad in [
        String::new(),
        "?window=day".to_owned(),
        format!("?start_ms={start}"),
        format!("?start_ms={end}&end_ms={start}"),
        format!("?start_ms={start}&end_ms={}", start + 26 * 60 * 60 * 1000),
        format!("?start_ms={later}&end_ms={}", later + day),
    ] {
        let (status, _) = get(&app, &format!("/v1/intelligence/overview{bad}")).await;
        assert_eq!(status, 400, "{bad}");
    }
}

#[tokio::test]
async fn the_routes_need_a_session() {
    let app = TestApp::new();
    for path in [
        day_articles(app.clock.now(), ""),
        day_overview(app.clock.now()),
    ] {
        let (status, _) = app
            .request_json(Request::get(path.as_str()).body(Body::empty()).unwrap())
            .await;
        assert_eq!(status, 401, "{path}");
    }
}

#[tokio::test]
async fn the_simulated_wire_answers_unchanged_within_a_slot() {
    let app = TestApp::new();
    let transport = MockFeed::new(app.clock.clone());
    let first = run(&app, &transport).await;
    assert_eq!(first.status, Some(SourceStatus::Fresh));
    assert_eq!(first.stored, MAX_NEW_PER_RUN);
    // Within the slot the newest story is the same; the partial first read is read whole again.
    let second = run(&app, &transport).await;
    assert_eq!(second.status, Some(SourceStatus::Fresh));
    let mut report = run(&app, &transport).await;
    while report.deferred > 0 {
        report = run(&app, &transport).await;
    }
    let settled = run(&app, &transport).await;
    assert_eq!(settled.status, Some(SourceStatus::Unchanged));
}

/// investingLive's descriptor keeps only what its terms allow.
#[test]
fn investinglive_keeps_headline_and_link_only() {
    let feed: &FeedSource = &INVESTINGLIVE;
    let source = &feed.source;
    assert!(!source.licence.rewriting);
    assert_eq!(feed.feed_url, "https://investinglive.com/feed/");
    assert_eq!(source.cadence, Duration::from_secs(300));
    let stored: Vec<_> = source
        .licence
        .stores
        .iter()
        .map(|field| field.as_str())
        .collect();
    assert_eq!(
        stored,
        ["headline", "link", "published_at", "byline", "section"]
    );
}
