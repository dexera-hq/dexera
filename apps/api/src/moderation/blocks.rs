//! Blocking: personal, and silent to the person blocked. Their messages reach the blocker marked,
//! for the page to fold away; their mentions leave the blocker no notification, and the blocker
//! does not see them type. Nothing changes for them or anyone else: what staff and a room's
//! moderators decide applies whoever blocked whom.

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use serde::Serialize;
use utoipa::ToSchema;

use super::{room::person_id, unavailable};
use crate::{
    AppState, auth,
    auth::credentials::Username,
    chat::{AuthorName, author_name},
    clock::Timestamp,
    error::{ApiError, ErrorResponse},
    limits::Action,
    store::{AccountId, AvatarId, StoreResult},
};

/// People one account blocks at most.
pub const MAX_BLOCKS: u32 = 500;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlockRecord {
    pub id: AccountId,
    pub name: Option<Username>,
    pub avatar: Option<AvatarId>,
    pub at: Timestamp,
}

/// What became of blocking someone.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Blocked {
    /// Now, or already.
    Done,
    /// The person blocks as many as anyone may.
    Full,
    /// Nobody has that id, or it is their own.
    Nobody,
}

/// Persistence for blocks, always the owner's own. D1 in Workers, memory in tests.
#[async_trait::async_trait]
pub trait BlockStore: Send + Sync {
    async fn block(
        &self,
        owner: AccountId,
        blocked: AccountId,
        now: Timestamp,
        max: u32,
    ) -> StoreResult<Blocked>;
    async fn unblock(&self, owner: AccountId, blocked: AccountId) -> StoreResult<()>;
    async fn blocks(&self, owner: AccountId) -> StoreResult<Vec<BlockRecord>>;
}

#[derive(Debug, Serialize, ToSchema)]
pub struct BlockedPerson {
    id: AccountId,
    name: AuthorName,
    #[serde(skip_serializing_if = "Option::is_none")]
    avatar: Option<AvatarId>,
    since_ms: Timestamp,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct BlockList {
    /// Newest first.
    #[schema(max_items = 500)]
    people: Vec<BlockedPerson>,
}

/// The people the person blocked.
#[utoipa::path(
    get,
    path = "/v1/chat/blocks",
    tag = "moderation",
    security(("session" = [])),
    responses(
        (status = 200, description = "Blocked people, newest first", body = BlockList),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn list_blocks(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<BlockList>, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let mut records = state
        .chat()?
        .blocks
        .blocks(viewer)
        .await
        .map_err(unavailable)?;
    records.sort_by_key(|record| std::cmp::Reverse(record.at));
    Ok(Json(BlockList {
        people: records
            .into_iter()
            .map(|record| BlockedPerson {
                id: record.id,
                name: author_name(record.name, &record.id),
                avatar: record.avatar,
                since_ms: record.at,
            })
            .collect(),
    }))
}

/// Blocks someone. Blocking them again changes nothing.
#[utoipa::path(
    put,
    path = "/v1/chat/blocks/{person}",
    tag = "moderation",
    security(("session" = [])),
    params(("person" = AccountId, Path, description = "The person")),
    responses(
        (status = 204, description = "The person is blocked"),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such person", body = ErrorResponse),
        (status = 409, description = "The most people allowed are blocked", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn block(
    Path(blocked): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let blocked = person_id(&blocked)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    state.spend(Action::Block, viewer, 1)?;
    let done = chat.blocks.block(viewer, blocked, now, MAX_BLOCKS).await;
    match done.map_err(unavailable)? {
        Blocked::Done => Ok(StatusCode::NO_CONTENT),
        Blocked::Full => Err(ApiError::BlockLimitReached),
        Blocked::Nobody => Err(ApiError::UnknownPerson),
    }
}

/// Unblocks someone. Unblocking someone not blocked changes nothing.
#[utoipa::path(
    delete,
    path = "/v1/chat/blocks/{person}",
    tag = "moderation",
    security(("session" = [])),
    params(("person" = AccountId, Path, description = "The person")),
    responses(
        (status = 204, description = "The person is not blocked"),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such person", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn unblock(
    Path(blocked): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let blocked = person_id(&blocked)?;
    let chat = state.chat()?;
    state.spend(Action::Block, viewer, 1)?;
    chat.blocks
        .unblock(viewer, blocked)
        .await
        .map_err(unavailable)?;
    Ok(StatusCode::NO_CONTENT)
}
