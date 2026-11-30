//! Bounded account-owned watchlists. A revision protects whole-document edits across devices.
//! Prices are batch reads through the market adapter and never write the account database.

use std::{
    collections::HashSet,
    sync::{Arc, Mutex},
    time::Duration,
};

use async_trait::async_trait;
use axum::{
    Json,
    extract::{
        Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::HeaderMap,
    response::Response,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    AppState,
    auth::{self, stream::StreamSession},
    clock::{Timer, Timestamp},
    error::{ApiError, ErrorBody, ErrorResponse},
    limits::Action,
    market::{DataSource, InstrumentId, MarketData, history::CATALOG_QUERIES},
    plan, sse,
    store::{AccountId, StoreError, StoreResult},
};

pub const MAX_LISTS: usize = 10;
pub const MAX_MARKETS: usize = 50;
pub const MAX_NAME_CHARS: usize = 40;
pub const BODY_LIMIT_BYTES: usize = 32 * 1024;
pub const FAVORITES_ID: &str = "favorites";
pub const FAVORITES_NAME: &str = "Favorites";
pub const MAX_REVISION: u32 = i32::MAX as u32;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Watchlist {
    /// `favorites` for the built-in list; otherwise a canonical UUID.
    #[schema(min_length = 1, max_length = 36)]
    pub id: String,
    #[schema(min_length = 1, max_length = 40)]
    pub name: String,
    #[schema(max_items = 50)]
    pub instruments: Vec<InstrumentId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Watchlists {
    #[schema(minimum = 0, maximum = 2147483647)]
    pub revision: u32,
    #[schema(min_items = 1, max_items = 10)]
    pub lists: Vec<Watchlist>,
}

impl Default for Watchlists {
    fn default() -> Self {
        Self {
            revision: 0,
            lists: vec![Watchlist {
                id: FAVORITES_ID.into(),
                name: FAVORITES_NAME.into(),
                instruments: vec![],
            }],
        }
    }
}

impl Watchlists {
    /// Also checks stored documents before returning them across the API boundary.
    pub fn valid(&self) -> bool {
        if self.revision > MAX_REVISION || self.lists.is_empty() || self.lists.len() > MAX_LISTS {
            return false;
        }
        let mut ids = HashSet::new();
        let mut names = HashSet::new();
        self.lists.iter().enumerate().all(|(index, list)| {
            let valid_id = if index == 0 {
                list.id == FAVORITES_ID && list.name == FAVORITES_NAME
            } else {
                Uuid::try_parse(&list.id).is_ok_and(|id| id.hyphenated().to_string() == list.id)
            };
            valid_id
                && ids.insert(&list.id)
                && names.insert(list.name.to_lowercase())
                && !list.name.is_empty()
                && list.name.trim() == list.name
                && list.name.chars().count() <= MAX_NAME_CHARS
                && !list.name.chars().any(char::is_control)
                && list.instruments.len() <= MAX_MARKETS
                && list.instruments.iter().collect::<HashSet<_>>().len() == list.instruments.len()
        })
    }
}

#[async_trait]
pub trait WatchlistStore: Send + Sync {
    /// An absent document is the default, without a write.
    async fn load(&self, owner: AccountId) -> StoreResult<Watchlists>;
    /// Atomically replaces only `owner`'s document at `expected`. False means a stale revision.
    async fn replace(
        &self,
        owner: AccountId,
        expected: u32,
        next: &Watchlists,
    ) -> StoreResult<bool>;
}

/// Storage behind watchlists and the timer that paces their streams of prices.
pub struct WatchlistServices {
    pub store: Arc<dyn WatchlistStore>,
    pub timer: Arc<dyn Timer>,
}

#[derive(Default)]
struct MemoryState {
    documents: std::collections::HashMap<AccountId, Watchlists>,
    unavailable: bool,
    loads: usize,
}

#[derive(Default)]
pub struct MemoryWatchlistStore(Mutex<MemoryState>);

impl MemoryWatchlistStore {
    /// How often a document was read.
    pub fn loads(&self) -> usize {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).loads
    }

    pub fn set_unavailable(&self, unavailable: bool) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).unavailable = unavailable;
    }
}

#[async_trait]
impl WatchlistStore for MemoryWatchlistStore {
    async fn load(&self, owner: AccountId) -> StoreResult<Watchlists> {
        let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        state.loads += 1;
        if state.unavailable {
            return Err(StoreError);
        }
        Ok(state.documents.get(&owner).cloned().unwrap_or_default())
    }

    async fn replace(
        &self,
        owner: AccountId,
        expected: u32,
        next: &Watchlists,
    ) -> StoreResult<bool> {
        let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if state.unavailable {
            return Err(StoreError);
        }
        if state.documents.get(&owner).map_or(0, |doc| doc.revision) != expected {
            return Ok(false);
        }
        state.documents.insert(owner, next.clone());
        Ok(true)
    }
}

fn unavailable(_: StoreError) -> ApiError {
    ApiError::WatchlistsUnavailable
}

#[utoipa::path(get, path = "/v1/watchlists", tag = "watchlists", security(("session" = [])),
    responses((status = 200, body = Watchlists), (status = 401, body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn get_watchlists(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Watchlists>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    Ok(Json(
        state
            .watchlists()?
            .store
            .load(owner)
            .await
            .map_err(unavailable)?,
    ))
}

#[utoipa::path(put, path = "/v1/watchlists", tag = "watchlists", security(("session" = [])), request_body = Watchlists,
    responses((status = 200, body = Watchlists), (status = 400, body = ErrorResponse), (status = 401, body = ErrorResponse),
        (status = 409, description = "Another edit was saved first; reload before retrying", body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn put_watchlists(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<Watchlists>, JsonRejection>,
) -> Result<Json<Watchlists>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let Json(mut next) = body.map_err(|_| ApiError::InvalidRequest)?;
    if !next.valid() || next.revision == MAX_REVISION {
        return Err(ApiError::InvalidRequest);
    }
    state.spend(Action::SaveWatchlists, owner, 1)?;
    let store = &state.watchlists()?.store;
    let current = store.load(owner).await.map_err(unavailable)?;
    if next.revision != current.revision {
        return Err(ApiError::WatchlistConflict);
    }
    if next.lists == current.lists {
        return Ok(Json(current));
    }
    // Existing entries can be retained/removed during provider outages or after delisting.
    // Newly added entries must be in the provider's current catalog.
    let old: HashSet<_> = current
        .lists
        .iter()
        .flat_map(|list| &list.instruments)
        .collect();
    let added: Vec<_> = next
        .lists
        .iter()
        .flat_map(|list| &list.instruments)
        .filter(|id| !old.contains(id))
        .collect();
    if !added.is_empty() {
        let catalog = state
            .market()?
            .instruments()
            .await
            .map_err(|_| ApiError::MarketDataUnavailable)?;
        let known: HashSet<_> = catalog.iter().map(|item| &item.id).collect();
        if added.iter().any(|id| !known.contains(id)) {
            return Err(ApiError::UnknownInstrument);
        }
    }
    let expected = next.revision;
    next.revision += 1;
    if !store
        .replace(owner, expected, &next)
        .await
        .map_err(unavailable)?
    {
        return Err(ApiError::WatchlistConflict);
    }
    Ok(Json(next))
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct WatchlistQuotesQuery {
    pub list: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct WatchlistQuote {
    pub instrument: InstrumentId,
    pub time_ms: Timestamp,
    pub last: f64,
    /// Ratio, as in market tickers: 0.05 means +5%.
    pub change_24h: f64,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct WatchlistQuotes {
    pub source: DataSource,
    /// Missing prices are unavailable, never zero or fabricated.
    #[schema(max_items = 50)]
    pub quotes: Vec<WatchlistQuote>,
}

impl WatchlistQuotes {
    /// The prices of `instruments` as they are now.
    async fn read(market: &dyn MarketData, instruments: &[InstrumentId]) -> Self {
        let prices = if instruments.is_empty() {
            Default::default()
        } else {
            market.last_prices(instruments).await
        };
        let quotes = instruments
            .iter()
            .filter_map(|instrument| {
                let price = prices.get(instrument)?;
                (price.last.is_finite()
                    && price.last > 0.0
                    && price.open_24h.is_finite()
                    && price.open_24h > 0.0
                    && price.change_24h().is_finite())
                .then(|| WatchlistQuote {
                    instrument: instrument.clone(),
                    time_ms: price.time_ms,
                    last: price.last,
                    change_24h: price.change_24h(),
                })
            })
            .collect();
        Self {
            source: market.source(),
            quotes,
        }
    }
}

/// `owner`'s list `id`. Nobody else's can be named: the document read is the owner's alone.
async fn owned_list(
    store: &dyn WatchlistStore,
    owner: AccountId,
    id: &str,
) -> Result<Watchlist, ApiError> {
    if id.len() > 36 {
        return Err(ApiError::InvalidRequest);
    }
    let document = store.load(owner).await.map_err(unavailable)?;
    document
        .lists
        .into_iter()
        .find(|list| list.id == id)
        .ok_or(ApiError::UnknownWatchlist)
}

/// One batch of a list's prices. The terminal follows `watchlist_stream`; pages opened before it
/// existed still ask here.
#[utoipa::path(get, path = "/v1/watchlists/quotes", tag = "watchlists", security(("session" = [])), params(WatchlistQuotesQuery),
    responses((status = 200, body = WatchlistQuotes), (status = 400, body = ErrorResponse), (status = 401, body = ErrorResponse),
        (status = 404, body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn watchlist_quotes(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<WatchlistQuotesQuery>, QueryRejection>,
) -> Result<Json<WatchlistQuotes>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let list = owned_list(&*state.watchlists()?.store, owner, &query.list).await?;
    Ok(Json(
        WatchlistQuotes::read(&**state.market()?, &list.instruments).await,
    ))
}

/// How often the stream sends prices.
pub const PRICE_POLL: Duration = Duration::from_secs(5);
/// Prices one stream sends at most. It lasts until the next are due, so reopening reads the
/// provider no more often than a stream that went on.
pub const MAX_READS: usize = 20;
/// Provider requests one read may take: the mid prices, and the two parts of the statistics once
/// for them and once for a catalog that is not stored.
const FETCHES_PER_READ: u32 = 5;
/// What a read that found prices is charged. It takes one, and the statistics it may have read
/// with them are then kept for a minute.
const FETCHES_PER_PRICED_READ: u32 = 2;
/// A read queries nothing itself, so only the session check counts. The catalog's queries are put
/// aside apart.
const RHYTHM: sse::Rhythm = sse::Rhythm {
    // The last one only ends the stream.
    polls: MAX_READS + 1,
    active: PRICE_POLL,
    quiet: PRICE_POLL,
    queries: 1,
};
/// A stream that finds prices lasts this long at least.
pub const SHORTEST_STREAM: Duration = Duration::from_secs(100);
/// One that finds none, in an outage or a list of delisted markets, whose reads may all miss the
/// provider's caches, ends sooner to stay within the plan's requests.
pub const SHORTEST_BLIND_STREAM: Duration = Duration::from_secs(50);

/// One server-sent event of `GET /v1/watchlists/stream`.
#[derive(Debug, Serialize, ToSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum WatchlistEvent {
    Quotes(WatchlistQuotes),
    /// The stream is open and nothing changed.
    Heartbeat {},
    /// The stream failed and ends after this event.
    Error {
        error: ErrorBody,
    },
}

/// Streams the prices of one of the person's lists every five seconds, the first at once, for its
/// markets as the stream opened. Prices that cannot be read are left out. The stream ends by itself
/// within two minutes, at the session's expiry, or within fifteen seconds once the session ends;
/// clients reconnect at once, and when they change the list.
#[utoipa::path(get, path = "/v1/watchlists/stream", tag = "watchlists", security(("session" = [])), params(WatchlistQuotesQuery),
    responses((status = 200, description = "An event stream; each `data:` line is one WatchlistEvent", body = WatchlistEvent, content_type = "text/event-stream"),
        (status = 400, body = ErrorResponse), (status = 401, body = ErrorResponse),
        (status = 404, body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn watchlist_stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<WatchlistQuotesQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let session = StreamSession::open(&state, &headers).await?;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let services = state.watchlists()?;
    let list = session
        .query(owned_list(&*services.store, session.owner, &query.list))
        .await?;
    let market = state.market()?.clone();
    // The catalog is read again each minute, so twice at most by a stream that finds prices.
    session.budget.reserve(2 * CATALOG_QUERIES);
    let pacing = session.pacing(&services.timer, RHYTHM);
    let instruments: Arc<[InstrumentId]> = list.instruments.into();
    let budget = session.budget.clone();
    let allowed = move || {
        let session = session.clone();
        async move { session.active().await.map_err(|e| unavailable(e).body()) }
    };
    // Carries the prices already sent and the provider requests left. The read after the last
    // prices ends the stream, when the next are due.
    let read = move |(sent, fetches): (usize, u32)| {
        let (market, instruments, budget) = (market.clone(), instruments.clone(), budget.clone());
        async move {
            if sent >= MAX_READS || fetches < FETCHES_PER_READ {
                return ((sent, fetches), Ok(None));
            }
            let quotes = WatchlistQuotes::read(&*market, &instruments).await;
            let spent = if quotes.quotes.is_empty() {
                budget.reserve(CATALOG_QUERIES);
                FETCHES_PER_READ
            } else {
                FETCHES_PER_PRICED_READ
            };
            let events = vec![WatchlistEvent::Quotes(quotes)];
            ((sent + 1, fetches - spent), Ok(Some(events)))
        }
    };
    let start = (0, plan::FETCHES_PER_INVOCATION);
    let signals = sse::Signals {
        heartbeat: || WatchlistEvent::Heartbeat {},
        error: |error| WatchlistEvent::Error { error },
    };
    let events = sse::polling(pacing, start, signals, allowed, read);
    Ok(sse::response(events, sse::POLL_RETRY))
}
