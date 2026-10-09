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
    clock::{Clock, Timestamp},
    config::AuthSecret,
    mail::{Email, MailError, Mailer},
    router,
    store::MemoryStore,
};
use http_body_util::BodyExt;
use serde_json::Value;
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
    pub store: Arc<MemoryStore>,
    pub mailer: Arc<RecordingMailer>,
    pub clock: Arc<FixedClock>,
}

impl TestApp {
    pub fn new() -> Self {
        let store = Arc::new(MemoryStore::default());
        let mailer = Arc::new(RecordingMailer::default());
        let clock = Arc::new(FixedClock::default());
        let router = router(AppState::ready(Services {
            store: store.clone(),
            mailer: mailer.clone(),
            clock: clock.clone(),
            secret: AuthSecret::parse(Some("test-secret-test-secret-test-secret")).unwrap(),
        }));
        Self {
            router,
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

pub async fn body_json(response: Response<Body>) -> Value {
    let body = response.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&body).unwrap()
}
