//! Private reviews of closed, account-owned wallet trades. Never part of AI context or execution.
pub mod sql;
pub mod store;
use crate::store::JournalVersionId;
use crate::{
    AppState, auth,
    clock::Timestamp,
    error::{ApiError, ErrorResponse},
    limits::Action,
    portfolio::{self, PortfolioTrade},
    store::{AccountId, WalletId},
    wallets::store::StoredLedger,
};
use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use utoipa::ToSchema;

crate::schema::named_schema!(
    JournalVersionId,
    crate::schema::string().pattern(Some(crate::schema::UUID_PATTERN))
);

pub const MAX_ENTRIES: usize = 200;
pub const NOTES_CHARS: usize = 2_000;
pub const MAX_TAGS: usize = 5;
pub const TAG_CHARS: usize = 24;
pub const BODY_LIMIT_BYTES: usize = 16 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct JournalDraft {
    pub version: Option<JournalVersionId>,
    #[schema(max_length = 2000)]
    pub notes: String,
    #[schema(max_items = 5)]
    pub tags: Vec<String>,
}
impl JournalDraft {
    pub fn valid(&self) -> bool {
        let mut tags = HashSet::new();
        self.notes.chars().count() <= NOTES_CHARS
            && !self
                .notes
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
            && (!self.notes.trim().is_empty() || !self.tags.is_empty())
            && self.tags.len() <= MAX_TAGS
            && self.tags.iter().all(|tag| {
                !tag.is_empty()
                    && tag.trim() == tag
                    && tag.chars().count() <= TAG_CHARS
                    && !tag.chars().any(char::is_control)
                    && tags.insert(tag.to_lowercase())
            })
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct JournalVersion {
    pub version: JournalVersionId,
}
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct JournalEntry {
    pub version: JournalVersionId,
    #[schema(max_length = 2000)]
    pub notes: String,
    #[schema(max_items = 5)]
    pub tags: Vec<String>,
    /// Canonical trade captured by Rust on creation, retained if the venue's history rolls off.
    pub trade: PortfolioTrade,
    pub recorded_at_ms: Timestamp,
    pub updated_at_ms: Timestamp,
}
#[derive(Debug, Serialize, ToSchema)]
pub struct JournalRecord {
    pub entry: Option<JournalEntry>,
}
#[derive(Debug, Serialize, ToSchema)]
pub struct JournalPage {
    #[schema(max_items = 200)]
    pub entries: Vec<JournalEntry>,
}
fn unavailable(_: crate::store::StoreError) -> ApiError {
    ApiError::JournalUnavailable
}
async fn wallet(
    state: &AppState,
    owner: AccountId,
    id: WalletId,
) -> Result<StoredLedger, ApiError> {
    state
        .wallets()?
        .store
        .ledger(owner, id)
        .await
        .map_err(unavailable)?
        .ok_or(ApiError::UnknownJournalTrade)
}
fn trade(stored: &StoredLedger, number: u32) -> Result<PortfolioTrade, ApiError> {
    portfolio::closed_trade(stored, number)?.ok_or(ApiError::UnknownJournalTrade)
}

#[utoipa::path(get, path = "/v1/journal", tag = "journal", security(("session" = [])),
 responses((status = 200, body = JournalPage), (status = 401, body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn list_journal(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<JournalPage>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let linked = state
        .wallets()?
        .store
        .ledgers(owner)
        .await
        .map_err(unavailable)?;
    let ids: HashSet<_> = linked.iter().map(|stored| stored.wallet.id).collect();
    let entries = state
        .journal()?
        .list(owner)
        .await
        .map_err(unavailable)?
        .into_iter()
        .filter(|entry| ids.contains(&entry.trade.wallet_id))
        .collect();
    Ok(Json(JournalPage { entries }))
}
#[utoipa::path(get, path = "/v1/journal/{wallet}/{number}", tag = "journal", security(("session" = [])),
 params(("wallet" = WalletId, Path), ("number" = u32, Path)),
 responses((status = 200, body = JournalRecord), (status = 401, body = ErrorResponse), (status = 404, body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn get_journal(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, number)): Path<(WalletId, u32)>,
) -> Result<Json<JournalRecord>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let stored = wallet(&state, owner, id).await?;
    let entry = state
        .journal()?
        .get(owner, id, number)
        .await
        .map_err(unavailable)?;
    if entry.is_none() {
        trade(&stored, number)?;
    }
    Ok(Json(JournalRecord { entry }))
}
#[utoipa::path(put, path = "/v1/journal/{wallet}/{number}", tag = "journal", security(("session" = [])),
 params(("wallet" = WalletId, Path), ("number" = u32, Path)), request_body = JournalDraft,
 responses((status = 200, body = JournalEntry), (status = 400, body = ErrorResponse), (status = 401, body = ErrorResponse), (status = 404, body = ErrorResponse), (status = 409, body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn put_journal(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, number)): Path<(WalletId, u32)>,
    body: Result<Json<JournalDraft>, JsonRejection>,
) -> Result<Json<JournalEntry>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let Json(draft) = body.map_err(|_| ApiError::InvalidJournalEntry)?;
    if !draft.valid() {
        return Err(ApiError::InvalidJournalEntry);
    }
    state.spend(Action::SaveJournal, owner, 1)?;
    let stored = wallet(&state, owner, id).await?;
    let store = state.journal()?;
    let current = store.get(owner, id, number).await.map_err(unavailable)?;
    if current.as_ref().map(|entry| entry.version) != draft.version {
        return Err(ApiError::JournalConflict);
    }
    if let Some(entry) = &current
        && entry.notes == draft.notes
        && entry.tags == draft.tags
    {
        return Ok(Json(entry.clone()));
    }
    let now = state.services()?.clock.now();
    let (trade, recorded) = match current {
        Some(entry) => (entry.trade, entry.recorded_at_ms),
        None => (trade(&stored, number)?, now),
    };
    let entry = JournalEntry {
        version: JournalVersionId::new(),
        notes: draft.notes,
        tags: draft.tags,
        trade,
        recorded_at_ms: recorded,
        updated_at_ms: now,
    };
    if !store
        .save(owner, draft.version, &entry)
        .await
        .map_err(unavailable)?
    {
        if draft.version.is_none()
            && store.list(owner).await.map_err(unavailable)?.len() >= MAX_ENTRIES
        {
            return Err(ApiError::JournalFull);
        }
        return Err(ApiError::JournalConflict);
    }
    Ok(Json(entry))
}
#[utoipa::path(delete, path = "/v1/journal/{wallet}/{number}", tag = "journal", security(("session" = [])),
 params(("wallet" = WalletId, Path), ("number" = u32, Path)), request_body = JournalVersion,
 responses((status = 204), (status = 400, body = ErrorResponse), (status = 401, body = ErrorResponse), (status = 404, body = ErrorResponse), (status = 409, body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn delete_journal(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, number)): Path<(WalletId, u32)>,
    body: Result<Json<JournalVersion>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    state.spend(Action::SaveJournal, owner, 1)?;
    wallet(&state, owner, id).await?;
    if !state
        .journal()?
        .delete(owner, id, number, body.version)
        .await
        .map_err(unavailable)?
    {
        return Err(ApiError::JournalConflict);
    }
    Ok(StatusCode::NO_CONTENT)
}
