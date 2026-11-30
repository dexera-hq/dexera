//! The streams each account holds open in the isolate, and what ends one for a newer one.

use std::{
    collections::{HashMap, VecDeque},
    pin::Pin,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicI64, Ordering},
    },
    task::{Context, Poll},
    time::Duration,
};

use axum::{
    body::{Body, Bytes, HttpBody},
    response::Response,
};
use futures_util::Stream;
use serde_json::json;

use super::{
    memory::{MAX_ENTRIES, lock},
    seconds,
};
use crate::{
    clock::{Clock, Timestamp},
    error::ApiError,
    store::AccountId,
};

/// Streams of one route one account may hold open in an isolate: a dozen tabs and devices, and as
/// many closed moments ago. A stream whose reader left is only dropped at its next write, up to
/// fifteen seconds later (measured on workerd), so places come back late. Opening another ends the
/// one quiet for longest, else the oldest, so a person's newest page always works.
pub const MAX_STREAMS: usize = 24;
/// What the ended stream's page is told to wait, so tabs do not end each other in turn.
pub const STREAM_WAIT: Duration = seconds(20);
pub const STREAMS_MESSAGE: &str =
    "Dexera is open in many tabs, so this one paused its live updates.";

/// Streams end after ten minutes, so one silent for longer is certainly gone.
const STREAM_LIFE: Duration = seconds(11 * 60);

/// What the registry and an open stream share.
#[derive(Debug)]
struct Place {
    ended: AtomicBool,
    /// When the stream was last polled, in Unix milliseconds.
    polled_at: AtomicI64,
}

type Slots = HashMap<(AccountId, String), VecDeque<Arc<Place>>>;

/// The streams open in the isolate.
#[derive(Default)]
pub(super) struct Streams(Arc<Mutex<Slots>>);

impl Streams {
    /// A place for a new stream, ending another of the account's on the same route past
    /// `MAX_STREAMS`.
    fn place(&self, account: AccountId, route: &str, now: Timestamp) -> Slot {
        let place = Arc::new(Place {
            ended: AtomicBool::new(false),
            polled_at: AtomicI64::new(now.unix_ms()),
        });
        let key = (account, route.to_owned());
        let mut streams = lock(&self.0);
        if streams.len() >= MAX_ENTRIES / 8 {
            let gone = (now - STREAM_LIFE).unix_ms();
            streams.retain(|_, open| {
                open.iter()
                    .any(|place| place.polled_at.load(Ordering::Relaxed) > gone)
            });
        }
        let open = streams.entry(key.clone()).or_default();
        while open.len() >= MAX_STREAMS {
            // Places are in the order they were opened, so a tie goes to the oldest.
            let quietest = open
                .iter()
                .enumerate()
                .min_by_key(|(_, place)| place.polled_at.load(Ordering::Relaxed))
                .map_or(0, |(index, _)| index);
            if let Some(replaced) = open.remove(quietest) {
                replaced.ended.store(true, Ordering::Relaxed);
                tracing::info!("stream_replaced");
            }
        }
        open.push_back(place.clone());
        Slot {
            streams: self.0.clone(),
            key,
            place,
        }
    }

    /// The response, ending with its reason if its place is taken.
    pub(super) fn open(
        &self,
        account: AccountId,
        route: &str,
        clock: Arc<dyn Clock>,
        response: Response,
    ) -> Response {
        let slot = self.place(account, route, clock.now());
        response.map(|body| {
            Body::from_stream(Replaceable {
                body: Some(body),
                slot,
                clock,
            })
        })
    }
}

/// An open stream's place, given back when its body is dropped.
struct Slot {
    streams: Arc<Mutex<Slots>>,
    key: (AccountId, String),
    place: Arc<Place>,
}

impl Drop for Slot {
    fn drop(&mut self) {
        let mut streams = lock(&self.streams);
        if let Some(open) = streams.get_mut(&self.key) {
            open.retain(|other| !Arc::ptr_eq(other, &self.place));
            if open.is_empty() {
                streams.remove(&self.key);
            }
        }
    }
}

/// A stream's body that ends, with an error event saying why, once its place is taken. Streams
/// wake at least every second, so that is when it notices.
struct Replaceable {
    body: Option<Body>,
    slot: Slot,
    clock: Arc<dyn Clock>,
}

impl Stream for Replaceable {
    type Item = Result<Bytes, axum::Error>;

    fn poll_next(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let now = self.clock.now().unix_ms();
        self.slot.place.polled_at.store(now, Ordering::Relaxed);
        if self.slot.place.ended.load(Ordering::Relaxed) {
            return Poll::Ready(self.body.take().map(|_| {
                let error = ApiError::StreamReplaced;
                let event = json!({ "type": "error", "error": error.body() });
                Ok(Bytes::from(format!("data: {event}\n\n")))
            }));
        }
        loop {
            let Some(body) = self.body.as_mut() else {
                return Poll::Ready(None);
            };
            return match Pin::new(body).poll_frame(context) {
                Poll::Pending => Poll::Pending,
                Poll::Ready(None) => Poll::Ready(None),
                Poll::Ready(Some(Err(error))) => Poll::Ready(Some(Err(error))),
                Poll::Ready(Some(Ok(frame))) => match frame.into_data() {
                    Ok(data) => Poll::Ready(Some(Ok(data))),
                    Err(_) => continue,
                },
            };
        }
    }
}
