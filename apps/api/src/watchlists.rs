//! Bounded account-owned watchlists. A revision protects whole-document edits across devices.
//! Prices are batch reads through the market adapter and never write the account database.

use std::{collections::HashSet, sync::Mutex};

use async_trait::async_trait;
use axum::{
    Json,
    extract::{
        Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::HeaderMap,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    AppState, auth,
    clock::Timestamp,
    error::{ApiError, ErrorResponse},
    limits::Action,
    market::{DataSource, InstrumentId},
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

#[derive(Default)]
struct MemoryState {
    documents: std::collections::HashMap<AccountId, Watchlists>,
    unavailable: bool,
}

#[derive(Default)]
pub struct MemoryWatchlistStore(Mutex<MemoryState>);

impl MemoryWatchlistStore {
    pub fn set_unavailable(&self, unavailable: bool) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).unavailable = unavailable;
    }
}

#[async_trait]
impl WatchlistStore for MemoryWatchlistStore {
    async fn load(&self, owner: AccountId) -> StoreResult<Watchlists> {
        let state = self.0.lock().unwrap_or_else(|e| e.into_inner());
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
        state.watchlists()?.load(owner).await.map_err(unavailable)?,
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
    let store = state.watchlists()?;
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
    if query.list.len() > 36 {
        return Err(ApiError::InvalidRequest);
    }
    let doc = state.watchlists()?.load(owner).await.map_err(unavailable)?;
    let list = doc
        .lists
        .iter()
        .find(|list| list.id == query.list)
        .ok_or(ApiError::UnknownWatchlist)?;
    let market = state.market()?;
    let prices = if list.instruments.is_empty() {
        Default::default()
    } else {
        market.last_prices(&list.instruments).await
    };
    let quotes = list
        .instruments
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
    Ok(Json(WatchlistQuotes {
        source: market.source(),
        quotes,
    }))
}
