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
    avatar::store::MemoryPictureStore,
    chat::{ChatServices, store::MemoryChatStore},
    clock::{Clock, Timer, Timestamp},
    config::AuthSecret,
    mail::{Email, MailError, Mailer},
    market::MarketData,
    mock::{
        assistant::MockAssistant,
        chat::{MockChat, PictureSource},
        market::MockMarket,
    },
    router,
    store::MemoryStore,
};
use futures_util::future::BoxFuture;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

pub const START: Timestamp = Timestamp::from_unix_ms(1_800_000_000_000);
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

pub struct TestApp {
    pub router: Router,
    session: Mutex<Option<String>>,
    pub store: Arc<MemoryStore>,
    pub chat: Arc<MemoryChatStore>,
    pub pictures: Arc<MemoryPictureStore>,
    pub mailer: Arc<RecordingMailer>,
    pub clock: Arc<FixedClock>,
}

impl TestApp {
    pub fn new() -> Self {
        Self::build(true, false)
    }

    /// Auth and chat work, but no market data or assistant provider is configured.
    pub fn without_providers() -> Self {
        Self::build(false, false)
    }

    /// With the chat simulation, its pictures served by `PixelPictures`.
    pub fn simulated() -> Self {
        Self::build(true, true)
    }

    fn build(providers: bool, simulated: bool) -> Self {
        let store = Arc::new(MemoryStore::default());
        let chat = Arc::new(MemoryChatStore::new(store.clone()));
        let pictures = Arc::new(MemoryPictureStore::default());
        let mailer = Arc::new(RecordingMailer::default());
        let clock = Arc::new(FixedClock::default());
        let timer = Arc::new(SteppingTimer(clock.clone()));
        let market: Arc<dyn MarketData> = Arc::new(MockMarket::new(clock.clone(), timer.clone()));
        let mut state = AppState::ready(Services {
            store: store.clone(),
            mailer: mailer.clone(),
            clock: clock.clone(),
            secret: AuthSecret::parse(Some("test-secret-test-secret-test-secret")).unwrap(),
        })
        .with_chat(ChatServices {
            store: chat.clone(),
            timer: timer.clone(),
            simulation: simulated.then(|| {
                Arc::new(MockChat::new(
                    chat.clone(),
                    chat.clone(),
                    store.clone(),
                    Some(pictures.clone()),
                    Arc::new(PixelPictures::default()),
                )) as _
            }),
        })
        .with_pictures(pictures.clone());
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
            chat,
            pictures,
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

pub async fn body_json(response: Response<Body>) -> Value {
    let body = response.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&body).unwrap()
}
