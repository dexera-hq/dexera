//! The model-backed stages through the news ingester (ADR 0029), with a scripted provider in
//! place of OpenRouter: what a model reads, what it may change, and that every failure leaves the
//! deterministic reading in place. Every story here is made up.

mod support;

use std::{sync::Arc, time::Duration};

use dexera_api::{
    ai::{
        Allowance, CompletionReply, DataUse, DecisionReply, ModelError, PAUSE_MODELS, Role, models,
    },
    clock::{Clock, Timestamp},
    intelligence::{
        NewsCategory, Pipeline,
        fetch::{Fetched, Validators},
        ingest,
        model::ModelStages,
        source::{FeedSource, ModelInput, SIMULATED},
    },
    mock::{
        models::ScriptedModels,
        news::{self, FeedItem, story_link},
    },
};
use serde_json::Value;
use support::{ScriptedFeed, TestApp};

/// A source like investingLive: no consent to rewrite, and a model reads only its headline.
static NO_CONSENT: FeedSource = FeedSource {
    rewriting: false,
    model_input: ModelInput::Headline,
    ..SIMULATED
};

const HEADLINE: &str = "Ether slides as the Fed signals patience on rate cuts";
const BODY: &str = "Ethereum fell while Powell said easing can wait. SECRETBODYWORD";

fn document(at: Timestamp) -> Fetched {
    let body = news::feed([FeedItem {
        link: story_link("eth"),
        title: HEADLINE,
        section: "Cryptocurrency",
        body: BODY,
        published: at - Duration::from_secs(10 * 60),
    }])
    .into_bytes();
    Fetched::Document {
        body,
        validators: Validators {
            etag: Some("\"1\"".to_owned()),
            last_modified: None,
        },
    }
}

/// A decision where `categories` hold, every other category does not, and each named market has
/// the given probability.
fn decision(categories: &[NewsCategory], markets: &[(&str, f64)]) -> DecisionReply {
    let mut answers: Vec<(String, Option<f64>)> = NewsCategory::ALL
        .iter()
        .map(|category| {
            let holds = categories.contains(category);
            (
                format!("category_{}", category.as_str()),
                Some(if holds { 0.9 } else { 0.05 }),
            )
        })
        .collect();
    for (market, probability) in markets {
        answers.push((format!("market_{market}"), Some(*probability)));
    }
    DecisionReply {
        model: "perplexity/pplx-decider-v1.3-20261101".to_owned(),
        answers,
    }
}

/// Runs the ingester once over `feed` with `provider` and `calls` model calls, and returns the
/// stored article.
async fn ingest_with(
    app: &TestApp,
    feed: &FeedSource,
    provider: Arc<ScriptedModels>,
    calls: u32,
) -> (Value, u32) {
    let allowance = Arc::new(Allowance::new(calls));
    let stages = Arc::new(ModelStages::new(provider, allowance.clone()));
    let now = app.clock.now();
    let report = ingest::run(
        feed,
        &ScriptedFeed::with([document(now)]),
        &*app.news,
        &Pipeline::deterministic().with_models(Some(stages)),
        now,
    )
    .await;
    assert_eq!(report.stored, 1);
    let end = now.unix_ms() + 60 * 60 * 1000;
    let (status, page) = app
        .get_json(&format!(
            "/v1/intelligence/articles?since_ms={}&until_ms={end}",
            end - 25 * 60 * 60 * 1000
        ))
        .await;
    assert_eq!(status, 200);
    (page["articles"][0].clone(), allowance.used())
}

#[tokio::test]
async fn the_decider_classifies_from_the_headline_alone_without_consent() {
    let app = TestApp::new();
    let provider = Arc::new(ScriptedModels::default());
    provider.decision(Ok(decision(
        &[NewsCategory::CentralBanks, NewsCategory::Crypto],
        &[("ETH-PERP", 0.95)],
    )));
    let (article, used) = ingest_with(&app, &NO_CONSENT, provider.clone(), 4).await;

    assert_eq!(
        used, 1,
        "one call; the rewriter is never asked without consent"
    );
    assert!(provider.completed().is_empty());
    assert_eq!(
        article["provenance"]["classifier"],
        "classify-1@perplexity/pplx-decider-v1.3-20261101"
    );
    assert_eq!(article["provenance"]["rewriter"], "normalize-2");
    assert_eq!(article["categories"][0], "central_banks");
    assert_eq!(article["categories"][1], "crypto");

    let sent = &provider.decided()[0];
    assert_eq!(sent.model, models::DECIDER);
    assert_eq!(sent.data, DataUse::Public);
    assert!(sent.state.contains(HEADLINE));
    assert!(
        !sent.state.contains("SECRETBODYWORD"),
        "the story's text never leaves without consent"
    );
    assert!(
        sent.questions
            .iter()
            .any(|question| question.key == "market_ETH-PERP")
    );
}

#[tokio::test]
async fn a_market_the_decider_rejects_loses_its_mention() {
    let app = TestApp::new();
    let provider = Arc::new(ScriptedModels::default());
    provider.decision(Ok(decision(
        &[NewsCategory::CentralBanks],
        &[("ETH-PERP", 0.1)],
    )));
    let (article, _) = ingest_with(&app, &NO_CONSENT, provider, 4).await;
    let impacts = article["impacts"].as_array().unwrap();
    assert!(
        !impacts
            .iter()
            .any(|impact| impact["instrument"] == "ETH-PERP" && impact["channel"] == "mention"),
        "{impacts:?}"
    );
    // Unnamed, ETH is moved by policy as BTC is, rather than dropped.
    let channel = |id: &str| {
        impacts
            .iter()
            .find(|impact| impact["instrument"] == id)
            .map(|impact| impact["channel"].clone())
    };
    assert_eq!(
        channel("ETH-PERP"),
        Some(Value::from("monetary_policy")),
        "{impacts:?}"
    );
}

#[tokio::test]
async fn an_item_the_rewriter_cannot_present_spends_no_model_call() {
    let app = TestApp::new();
    let provider = Arc::new(ScriptedModels::default());
    let allowance = Arc::new(Allowance::new(4));
    let stages = Arc::new(ModelStages::new(provider.clone(), allowance.clone()));
    let now = app.clock.now();
    let body = news::feed([FeedItem {
        link: story_link("noise"),
        title: "-- $$$",
        section: "Cryptocurrency",
        body: BODY,
        published: now - Duration::from_secs(10 * 60),
    }])
    .into_bytes();
    let report = ingest::run(
        &NO_CONSENT,
        &ScriptedFeed::with([Fetched::Document {
            body,
            validators: Validators::default(),
        }]),
        &*app.news,
        &Pipeline::deterministic().with_models(Some(stages)),
        now,
    )
    .await;
    assert_eq!((report.stored, report.invalid), (0, 1));
    assert!(provider.decided().is_empty());
    assert_eq!(allowance.used(), 0);
}

#[tokio::test]
async fn failures_fall_back_to_the_next_model_then_to_the_dictionary() {
    let app = TestApp::new();
    let provider = Arc::new(ScriptedModels::default());
    provider
        .decision(Err(ModelError::RateLimited))
        .decision(Err(ModelError::Timeout));
    let (article, used) = ingest_with(&app, &NO_CONSENT, provider.clone(), 4).await;
    assert_eq!(used, 2);
    let tried: Vec<_> = provider.decided().iter().map(|sent| sent.model).collect();
    assert_eq!(tried, [models::DECIDER, models::DECIDER_FLASH]);
    assert_eq!(article["provenance"]["classifier"], "keywords-1");
    assert!(
        article["impacts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|impact| impact["instrument"] == "ETH-PERP"),
        "the lexicon's reading stands"
    );
}

#[tokio::test]
async fn an_unanswered_category_is_invalid_and_the_flash_model_answers() {
    let app = TestApp::new();
    let provider = Arc::new(ScriptedModels::default());
    let mut partial = decision(&[NewsCategory::Crypto], &[]);
    partial.answers[0].1 = None;
    provider
        .decision(Ok(partial))
        .decision(Ok(decision(&[NewsCategory::Crypto], &[("ETH-PERP", 0.9)])));
    let (article, used) = ingest_with(&app, &NO_CONSENT, provider, 4).await;
    assert_eq!(used, 2);
    assert_eq!(article["categories"][0], "crypto");
    assert!(
        article["provenance"]["classifier"]
            .as_str()
            .unwrap()
            .starts_with("classify-1@")
    );
}

#[tokio::test]
async fn no_allowance_means_no_call() {
    let app = TestApp::new();
    let provider = Arc::new(ScriptedModels::default());
    let (article, used) = ingest_with(&app, &SIMULATED, provider.clone(), 0).await;
    assert_eq!(used, 0);
    assert!(provider.decided().is_empty() && provider.completed().is_empty());
    assert_eq!(article["provenance"]["classifier"], "keywords-1");
    assert_eq!(article["provenance"]["rewriter"], "normalize-2");
    assert_eq!(PAUSE_MODELS, "PAUSE_AI_MODELS");
}

#[tokio::test]
async fn a_consenting_source_is_rewritten_and_an_invalid_brief_is_not() {
    let app = TestApp::new();
    let provider = Arc::new(ScriptedModels::default());
    provider
        .decision(Ok(decision(&[NewsCategory::Crypto], &[("ETH-PERP", 0.9)])))
        .completion(Ok(CompletionReply {
            model: models::GEMMA.id.to_owned(),
            content: r#"{"headline":"Ether drops as Fed officials signal patience","summary":"Ether fell after Fed officials said they are in no hurry to cut rates, a reminder that crypto still trades on policy."}"#.to_owned(),
        }));
    let (article, used) = ingest_with(&app, &SIMULATED, provider.clone(), 4).await;
    assert_eq!(used, 2);
    assert_eq!(
        article["headline"],
        "Ether drops as Fed officials signal patience"
    );
    assert!(
        article["summary"]
            .as_str()
            .unwrap()
            .starts_with("Ether fell")
    );
    assert_eq!(
        article["provenance"]["rewriter"],
        format!("rewrite-1@{}", models::GEMMA.id)
    );
    let sent = &provider.completed()[0];
    assert_eq!(sent.data, DataUse::Licensed);
    assert_eq!(sent.role, Role::Rewriter);
    assert!(
        sent.user.contains("SECRETBODYWORD"),
        "a consenting source lends its text"
    );
    assert_eq!(provider.decided()[0].data, DataUse::Licensed);
    // The model's brief is shown, never the source's text.
    assert!(!article.to_string().contains("SECRETBODYWORD"));

    let app = TestApp::new();
    let provider = Arc::new(ScriptedModels::default());
    provider
        .decision(Ok(decision(&[NewsCategory::Crypto], &[])))
        .completion(Ok(CompletionReply {
            model: models::GEMMA.id.to_owned(),
            content: r#"{"headline":"Click here","summary":"See https://example.com"}"#.to_owned(),
        }));
    let (article, _) = ingest_with(&app, &SIMULATED, provider, 4).await;
    assert_eq!(article["headline"], HEADLINE);
    assert_eq!(article["provenance"]["rewriter"], "normalize-2");
}
