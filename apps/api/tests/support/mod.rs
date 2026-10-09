#![allow(dead_code)]

use std::{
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
    clock::{Clock, Timer, Timestamp},
    config::AuthSecret,
    mail::{Email, MailError, Mailer},
    market::MarketData,
    mock::{assistant::MockAssistant, market::MockMarket},
    router,
    store::MemoryStore,
};
use futures_util::future::BoxFuture;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

pub const START: Timestamp = Timestamp::from_unix_ms(1_800_000_000_000);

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

pub struct TestApp {
    pub router: Router,
    session: Mutex<Option<String>>,
    pub store: Arc<MemoryStore>,
    pub mailer: Arc<RecordingMailer>,
    pub clock: Arc<FixedClock>,
}

impl TestApp {
    pub fn new() -> Self {
        Self::build(true)
    }

    /// Auth works, but no market data or assistant provider is configured.
    pub fn without_providers() -> Self {
        Self::build(false)
    }

    fn build(providers: bool) -> Self {
        let store = Arc::new(MemoryStore::default());
        let mailer = Arc::new(RecordingMailer::default());
        let clock = Arc::new(FixedClock::default());
        let timer = Arc::new(SteppingTimer(clock.clone()));
        let market: Arc<dyn MarketData> = Arc::new(MockMarket::new(clock.clone(), timer.clone()));
        let mut state = AppState::ready(Services {
            store: store.clone(),
            mailer: mailer.clone(),
            clock: clock.clone(),
            secret: AuthSecret::parse(Some("test-secret-test-secret-test-secret")).unwrap(),
        });
        if providers {
            state = state
                .with_market(market.clone())
                .with_assistant(Arc::new(MockAssistant::new(market, clock.clone(), timer)));
        }
        let router = router(state);
        Self {
            router,
            session: Mutex::new(None),
            store,
            mailer,
            clock,
        }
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
}

impl TestApp {
    /// Signs a new account in and returns its session token.
    pub async fn sign_in(&self, email: &str) -> String {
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
        assert_eq!(status, 201);
        body["token"].as_str().unwrap().to_owned()
    }
}

impl TestApp {
    /// One signed-in session per app, for routes that only need any account.
    pub async fn session_token(&self) -> String {
        if let Some(token) = self.session.lock().unwrap().clone() {
            return token;
        }
        let token = self.sign_in("member@example.com").await;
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

pub async fn body_json(response: Response<Body>) -> Value {
    let body = response.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&body).unwrap()
}
