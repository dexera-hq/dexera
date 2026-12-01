//! A room's people, what those with power there do, its log, leaving it and coming back.

use axum::{
    Json,
    extract::{Path, Query, State, rejection::JsonRejection, rejection::QueryRejection},
    http::{HeaderMap, StatusCode},
};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use utoipa::ToSchema;

use super::{
    AUDIT_PAGE, AuditLog, AuditQuery, Deed, MAX_PEOPLE, MAX_TIME_OUT_MINUTES, RoomAction, RoomRole,
    ShutOut, decide, reason,
    standing::{self, Rank, Standing},
    store::{Effect, Left, PersonRecord, Who},
    unavailable,
};
use crate::{
    AppState, auth,
    chat::{AuthorName, ChatRoom, ChatServices, MAX_OWNED_ROOMS, author_name, message_id, room_id},
    clock::Timestamp,
    error::{ApiError, ErrorResponse},
    limits::Action,
    store::{AccountId, AvatarId, MessageId, RoomId},
};

/// Someone in a room, as the viewer may see and treat them.
#[derive(Debug, Serialize, ToSchema)]
pub struct RoomPerson {
    id: AccountId,
    name: AuthorName,
    #[serde(skip_serializing_if = "Option::is_none")]
    avatar: Option<AvatarId>,
    role: RoomRole,
    /// On the platform's staff.
    staff: bool,
    you: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    timed_out_until_ms: Option<Timestamp>,
    #[serde(skip_serializing_if = "Option::is_none")]
    shut_out: Option<ShutOut>,
    /// What the viewer may do to them now.
    #[schema(max_items = 9)]
    actions: Vec<RoomAction>,
}

impl RoomPerson {
    fn new(person: PersonRecord, viewer: AccountId, standing: &Standing, now: Timestamp) -> Self {
        let same = person.id == viewer;
        // What was decided about someone is for them and for those who decide.
        let trusted = same || standing.power(now) > Rank::Member;
        let target = &person.standing;
        Self {
            id: person.id,
            name: author_name(person.name, &person.id),
            avatar: person.avatar,
            role: if target.owner() {
                RoomRole::Owner
            } else if target.moderator() {
                RoomRole::Moderator
            } else {
                RoomRole::Member
            },
            staff: target.role != super::PlatformRole::Member,
            you: same,
            timed_out_until_ms: target.timed_out_until(now).filter(|_| trusted),
            shut_out: target.shut_out.filter(|_| trusted),
            actions: RoomAction::ALL
                .iter()
                .copied()
                .filter(|action| standing::may(*action, standing, target, same, now).is_ok())
                .collect(),
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RoomPeople {
    /// The owner, the moderators, and the members when the room is private. For those with power
    /// there, also people timed out or shut out.
    #[schema(max_items = 200)]
    people: Vec<RoomPerson>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RoomActionRequest {
    action: RoomAction,
    /// How long, for a timeout.
    #[serde(default)]
    #[schema(minimum = 1, maximum = 40320)]
    minutes: Option<u32>,
    /// Kept in the log. One line.
    #[serde(default)]
    #[schema(max_length = 200)]
    reason: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct MessageRemoval {
    /// Kept in the log. One line.
    #[serde(default)]
    #[schema(max_length = 200)]
    reason: Option<String>,
}

/// A person id from a path; anything else names nobody.
pub(crate) fn person_id(value: &str) -> Result<AccountId, ApiError> {
    AccountId::parse(value).ok_or(ApiError::UnknownPerson)
}

/// The viewer's standing in the room, or 404 when they cannot open it.
pub(crate) async fn viewer_in(
    chat: &ChatServices,
    room: RoomId,
    viewer: AccountId,
) -> Result<Standing, ApiError> {
    chat.moderation
        .person(Who::Id(viewer), Some(room))
        .await
        .map_err(unavailable)?
        .map(|person| person.standing)
        .filter(Standing::can_open)
        .ok_or(ApiError::UnknownRoom)
}

/// The room's people, and what the viewer may do to each.
#[utoipa::path(
    get,
    path = "/v1/chat/rooms/{room}/people",
    tag = "moderation",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room")),
    responses(
        (status = 200, description = "The room's people", body = RoomPeople),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such room, or a private room the person is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn room_people(
    Path(room): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<RoomPeople>, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let room = room_id(&room)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    let standing = viewer_in(chat, room, viewer).await?;
    let records = chat
        .moderation
        .people(room, now, MAX_PEOPLE)
        .await
        .map_err(unavailable)?;
    let trusted = standing.power(now) > Rank::Member;
    let mut people: Vec<RoomPerson> = records
        .into_iter()
        .filter(|person| {
            let them = &person.standing;
            trusted || (them.can_open() && (them.private() || them.owner() || them.moderator()))
        })
        .map(|person| RoomPerson::new(person, viewer, &standing, now))
        .collect();
    people.sort_by_key(|person| {
        (
            person.shut_out.is_some(),
            RoomRole::ALL.iter().position(|role| *role == person.role),
            person.name.as_str().to_lowercase(),
        )
    });
    Ok(Json(RoomPeople { people }))
}

async fn person_in(
    chat: &ChatServices,
    room: RoomId,
    person: AccountId,
    viewer: AccountId,
    now: Timestamp,
) -> Result<Json<RoomPerson>, ApiError> {
    let standing = viewer_in(chat, room, viewer).await?;
    let person = chat
        .moderation
        .person(Who::Id(person), Some(room))
        .await
        .map_err(unavailable)?
        // Someone outside a private room is nobody there.
        .filter(|person| person.standing.can_open() || person.standing.shut_out.is_some())
        .filter(|person| person.standing.shut_out.is_none() || standing.power(now) > Rank::Member)
        .ok_or(ApiError::UnknownPerson)?;
    Ok(Json(RoomPerson::new(person, viewer, &standing, now)))
}

/// One person in the room, and what the viewer may do to them.
#[utoipa::path(
    get,
    path = "/v1/chat/rooms/{room}/people/{person}",
    tag = "moderation",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room"), ("person" = AccountId, Path, description = "The person")),
    responses(
        (status = 200, description = "The person", body = RoomPerson),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such room or person, or a private room the viewer is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn room_person(
    Path((room, person)): Path<(String, String)>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<RoomPerson>, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let room = room_id(&room)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    // The room first, so nobody learns of people through a room they cannot open.
    person_in(chat, room, person_id(&person)?, viewer, now).await
}

/// Times a person out, removes or bans them, lets them back in, makes them a moderator or no
/// longer one, or gives them the room. Those who lose access lose it at once, on open streams too.
#[utoipa::path(
    post,
    path = "/v1/chat/rooms/{room}/people/{person}/actions",
    tag = "moderation",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room"), ("person" = AccountId, Path, description = "The person")),
    request_body = RoomActionRequest,
    responses(
        (status = 200, description = "The person, as they now stand", body = RoomPerson),
        (status = 400, description = "Malformed request", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "The viewer stands too low for it", body = ErrorResponse),
        (status = 404, description = "No such room or person, or a private room the viewer is not in", body = ErrorResponse),
        (status = 409, description = "Already so, or the person owns the most rooms allowed", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn act_in_room(
    Path((room, person)): Path<(String, String)>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<RoomActionRequest>, JsonRejection>,
) -> Result<Json<RoomPerson>, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let room = room_id(&room)?;
    let person = person_id(&person)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    let action = body.action;
    let until = match (action, body.minutes) {
        (RoomAction::TimeOut, Some(minutes)) if (1..=MAX_TIME_OUT_MINUTES).contains(&minutes) => {
            Some(now + Duration::from_secs(u64::from(minutes) * 60))
        }
        (RoomAction::TimeOut, _) | (_, Some(_)) => return Err(ApiError::InvalidRequest),
        _ => None,
    };
    let effect = match action {
        // A message is deleted by naming it.
        RoomAction::DeleteMessage => return Err(ApiError::InvalidRequest),
        RoomAction::TimeOut | RoomAction::EndTimeOut => Effect::TimeOut(until),
        RoomAction::Remove => Effect::ShutOut(ShutOut::Removed),
        RoomAction::Ban => Effect::ShutOut(ShutOut::Banned),
        RoomAction::Readmit => Effect::Readmit,
        RoomAction::MakeModerator => Effect::Moderator(true),
        RoomAction::UnmakeModerator => Effect::Moderator(false),
        RoomAction::Transfer => Effect::Transfer {
            max_owned: MAX_OWNED_ROOMS,
        },
    };
    let deed = Deed {
        action: action.into(),
        actor: viewer,
        target: person,
        room: Some(room),
        in_room: true,
        message: None,
        report: None,
        reason: reason(body.reason.as_deref())?,
        until,
        detail: None,
    };
    decide(&state, chat, deed, |actor, target, now| {
        standing::may(action, actor, target, viewer == person, now)
            .map(|rank| (rank, effect.clone()))
    })
    .await?;
    person_in(chat, room, person, viewer, now).await
}

/// Deletes someone's message, as a moderator of the room, its owner or, in a public room, staff.
#[utoipa::path(
    post,
    path = "/v1/chat/rooms/{room}/messages/{message}/removal",
    tag = "moderation",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room"), ("message" = MessageId, Path, description = "The message")),
    request_body = MessageRemoval,
    responses(
        (status = 204, description = "The message was deleted"),
        (status = 400, description = "Malformed request", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "The viewer stands too low for it", body = ErrorResponse),
        (status = 404, description = "No such room or message, or a private room the viewer is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn remove_message(
    Path((room, message)): Path<(String, String)>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<MessageRemoval>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let room = room_id(&room)?;
    let message = message_id(&message)?;
    let chat = state.chat()?;
    chat.open_room(room, viewer).await?;
    let author = chat
        .store
        .message(room, message, viewer)
        .await
        .map_err(unavailable)?
        .ok_or(ApiError::UnknownMessage)?
        .author;
    let deed = Deed {
        action: RoomAction::DeleteMessage.into(),
        actor: viewer,
        target: author,
        room: Some(room),
        in_room: true,
        message: Some(message),
        report: None,
        reason: reason(body.reason.as_deref())?,
        until: None,
        detail: None,
    };
    decide(&state, chat, deed, |actor, target, now| {
        // Whoever wrote it may have left the private room since: their message is still there.
        match standing::may(
            RoomAction::DeleteMessage,
            actor,
            target,
            viewer == author,
            now,
        ) {
            Err(standing::Refusal::UnknownPerson) if actor.power(now) > target.rank() => {
                Ok(actor.power(now))
            }
            Err(standing::Refusal::UnknownPerson) => Err(standing::Refusal::Forbidden),
            decided => decided,
        }
        .map(|rank| (rank, Effect::DeleteMessage(message)))
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// What was done in the room and by whom, for its owner, its moderators and, when it is public,
/// staff. Staff are not named to the room.
#[utoipa::path(
    get,
    path = "/v1/chat/rooms/{room}/audit",
    tag = "moderation",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room"), AuditQuery),
    responses(
        (status = 200, description = "The room's log, newest first", body = AuditLog),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "The viewer stands too low for it", body = ErrorResponse),
        (status = 404, description = "No such room, or a private room the viewer is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn room_audit(
    Path(room): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<AuditQuery>, QueryRejection>,
) -> Result<Json<AuditLog>, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let room = room_id(&room)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    let power = viewer_in(chat, room, viewer).await?.power(now);
    if power == Rank::Member {
        return Err(ApiError::NotAllowed);
    }
    let records = chat
        .moderation
        .room_audit(room, query.before(), AUDIT_PAGE + 1)
        .await
        .map_err(unavailable)?;
    Ok(Json(AuditLog::new(records, power < Rank::StaffModerator)))
}

/// Leaves the room, with any role in it. An owner gives the room to someone or deletes it first.
/// A private room then needs its password again; a public one is only put away, and mentions
/// there no longer notify.
#[utoipa::path(
    delete,
    path = "/v1/chat/rooms/{room}/membership",
    tag = "moderation",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room")),
    responses(
        (status = 204, description = "The person left"),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such room, or a private room the person is not in", body = ErrorResponse),
        (status = 409, description = "The person owns the room", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn leave_room(
    Path(room): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let room = room_id(&room)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    state.spend(Action::Membership, viewer, 1)?;
    let left = chat.moderation.leave(room, viewer, now).await;
    match left.map_err(unavailable)? {
        Left::Done => Ok(StatusCode::NO_CONTENT),
        Left::Owner => Err(ApiError::OwnerCannotLeave),
        Left::Outside => Err(ApiError::UnknownRoom),
    }
}

/// Comes back to a public room the person left.
#[utoipa::path(
    put,
    path = "/v1/chat/rooms/{room}/membership",
    tag = "moderation",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room")),
    responses(
        (status = 200, description = "The room", body = ChatRoom),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such room, or a private room the person is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn return_to_room(
    Path(room): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<ChatRoom>, ApiError> {
    let account = auth::authenticate(&state, &headers).await?.account;
    let room = room_id(&room)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    state.spend(Action::Membership, account.id, 1)?;
    chat.moderation
        .return_to(room, account.id)
        .await
        .map_err(unavailable)?;
    let record = chat.open_room(room, account.id).await?;
    Ok(Json(ChatRoom::new(record, account.id, account.role, now)))
}
