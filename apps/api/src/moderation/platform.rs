//! The Moderation page: the staff, one person at a time, and the platform's log. A member is told
//! none of it exists (404), as everything hidden is.

use axum::{
    Json,
    extract::{Path, Query, State, rejection::JsonRejection, rejection::QueryRejection},
    http::HeaderMap,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use super::{
    AUDIT_PAGE, AuditLog, AuditQuery, Deed, FOREVER, MAX_PEOPLE, PlatformRole, Reason,
    SuspensionDays, decide,
    room::person_id,
    standing::{self, Rank, Standing},
    store::{Effect, PersonRecord, Scope, Who},
    unavailable,
};
use crate::{
    AppState, auth,
    auth::credentials::Username,
    chat::{AuthorName, ChatServices, author_name},
    clock::{Timestamp, days},
    error::{ApiError, ErrorResponse},
    store::{AccountId, AvatarId},
};

/// A person as staff see them.
#[derive(Debug, Serialize, ToSchema)]
pub struct PlatformPerson {
    id: AccountId,
    name: AuthorName,
    #[serde(skip_serializing_if = "Option::is_none")]
    avatar: Option<AvatarId>,
    role: PlatformRole,
    you: bool,
    suspended: bool,
    /// Absent when it has no end.
    #[serde(skip_serializing_if = "Option::is_none")]
    suspended_until_ms: Option<Timestamp>,
    /// Whether the viewer may suspend them, or end it.
    may_suspend: bool,
    /// The roles the viewer may give them now.
    #[schema(max_items = 3)]
    may_become: Vec<PlatformRole>,
}

impl PlatformPerson {
    /// The person as `viewer` sees them, when the platform has this many admins.
    fn new(
        person: PersonRecord,
        viewer: AccountId,
        actor: &Standing,
        admins: usize,
        now: Timestamp,
    ) -> Self {
        let target = &person.standing;
        let same = person.id == viewer;
        let until = target.suspended_until(now);
        // The store refuses it too, whoever else steps down meanwhile.
        let only_admin = target.role == PlatformRole::Admin && admins <= 1;
        Self {
            id: person.id,
            name: author_name(person.name, &person.id),
            avatar: person.avatar,
            role: target.role,
            you: same,
            suspended: until.is_some(),
            suspended_until_ms: until.filter(|until| *until != FOREVER),
            may_suspend: standing::may_suspend(until.is_none(), actor, target, same, now).is_ok(),
            may_become: PlatformRole::ALL
                .iter()
                .copied()
                .filter(|_| !only_admin)
                .filter(|role| standing::may_set_role(*role, actor, target, same, now).is_ok())
                .collect(),
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct Staff {
    #[schema(max_items = 200)]
    people: Vec<PlatformPerson>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct PersonQuery {
    /// The person's exact username, whatever its case.
    username: String,
}

/// What to do to someone, with what it takes.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum PlatformActionRequest {
    Suspend {
        /// How long. Without it, it has no end.
        #[serde(default)]
        days: Option<SuspensionDays>,
        #[serde(default)]
        reason: Option<Reason>,
    },
    EndSuspension {},
    SetRole {
        role: PlatformRole,
    },
}

/// The viewer as staff, or 404.
pub(crate) async fn staff(
    state: &AppState,
    chat: &ChatServices,
    headers: &HeaderMap,
) -> Result<(AccountId, Standing), ApiError> {
    let account = auth::authenticate(state, headers).await?.account;
    let now = state.services()?.clock.now();
    chat.moderation
        .person(Who::Id(account.id), None)
        .await
        .map_err(unavailable)?
        .map(|person| person.standing)
        .filter(|standing| standing::is_staff(standing, now))
        .map(|standing| (account.id, standing))
        .ok_or(ApiError::UnknownPage)
}

async fn staff_records(chat: &ChatServices) -> Result<Vec<PersonRecord>, ApiError> {
    chat.moderation.staff(MAX_PEOPLE).await.map_err(unavailable)
}

fn admins(staff: &[PersonRecord]) -> usize {
    staff
        .iter()
        .filter(|person| person.standing.role == PlatformRole::Admin)
        .count()
}

/// One person as the viewer, who acts as `actor`, sees them.
async fn seen_by(
    chat: &ChatServices,
    who: Who<'_>,
    viewer: AccountId,
    actor: &Standing,
    now: Timestamp,
) -> Result<Json<PlatformPerson>, ApiError> {
    let person = chat
        .moderation
        .person(who, None)
        .await
        .map_err(unavailable)?
        .ok_or(ApiError::UnknownPerson)?;
    // How many admins there are matters for an admin alone.
    let admins = if person.standing.role == PlatformRole::Admin {
        admins(&staff_records(chat).await?)
    } else {
        0
    };
    Ok(Json(PlatformPerson::new(
        person, viewer, actor, admins, now,
    )))
}

/// Everyone with a platform role.
#[utoipa::path(
    get,
    path = "/v1/moderation/staff",
    tag = "moderation",
    security(("session" = [])),
    responses(
        (status = 200, description = "The staff", body = Staff),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "The person is not staff", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn list_staff(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Staff>, ApiError> {
    let chat = state.chat()?;
    let (viewer, actor) = staff(&state, chat, &headers).await?;
    let now = state.services()?.clock.now();
    let mut records = staff_records(chat).await?;
    let admins = admins(&records);
    records.sort_by_key(|person| {
        (
            std::cmp::Reverse(Rank::from(person.standing.role)),
            person.name.as_ref().map(Username::key),
        )
    });
    Ok(Json(Staff {
        people: records
            .into_iter()
            .map(|person| PlatformPerson::new(person, viewer, &actor, admins, now))
            .collect(),
    }))
}

/// One person, by username.
#[utoipa::path(
    get,
    path = "/v1/moderation/people",
    tag = "moderation",
    security(("session" = [])),
    params(PersonQuery),
    responses(
        (status = 200, description = "The person", body = PlatformPerson),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "Nobody has that name, or the viewer is not staff", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn find_person(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<PersonQuery>, QueryRejection>,
) -> Result<Json<PlatformPerson>, ApiError> {
    let chat = state.chat()?;
    let (viewer, actor) = staff(&state, chat, &headers).await?;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let name = Username::parse(query.username.trim()).ok_or(ApiError::UnknownPerson)?;
    let now = state.services()?.clock.now();
    seen_by(chat, Who::Named(&name.key()), viewer, &actor, now).await
}

/// Suspends a person from taking part in any room, ends that, or gives them a platform role.
#[utoipa::path(
    post,
    path = "/v1/moderation/people/{person}/actions",
    tag = "moderation",
    security(("session" = [])),
    params(("person" = AccountId, Path, description = "The person")),
    request_body = PlatformActionRequest,
    responses(
        (status = 200, description = "The person, as they now stand", body = PlatformPerson),
        (status = 400, description = "Malformed request", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "The viewer stands too low for it", body = ErrorResponse),
        (status = 404, description = "No such person, or the viewer is not staff", body = ErrorResponse),
        (status = 409, description = "Already so, or it would leave no admin", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn act_on_platform(
    Path(person): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<PlatformActionRequest>, JsonRejection>,
) -> Result<Json<PlatformPerson>, ApiError> {
    let chat = state.chat()?;
    let (viewer, _) = staff(&state, chat, &headers).await?;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let person = person_id(&person)?;
    let now = state.services()?.clock.now();
    let same = viewer == person;
    let (effect, reason) = match body {
        PlatformActionRequest::Suspend {
            days: count,
            reason,
        } => {
            let until = count.map_or(FOREVER, |count| now + days(count.get()));
            (Effect::Suspend(Some(until)), reason)
        }
        PlatformActionRequest::EndSuspension {} => (Effect::Suspend(None), None),
        PlatformActionRequest::SetRole { role } => (
            Effect::Role {
                role,
                stepping_down: same,
            },
            None,
        ),
    };
    let role = effect.role();
    let suspends = effect.until().is_some();
    let deed = Deed {
        actor: viewer,
        target: person,
        scope: Scope::Platform { about: None },
        report: None,
        reason,
        effect,
    };
    decide(&state, chat, deed, |actor, target, now| match role {
        Some(role) => standing::may_set_role(role, actor, target, same, now),
        None => standing::may_suspend(suspends, actor, target, same, now),
    })
    .await?;
    // Read again: they may have changed their own role.
    let actor = chat
        .moderation
        .person(Who::Id(viewer), None)
        .await
        .map_err(unavailable)?
        .ok_or(ApiError::Unauthenticated)?;
    seen_by(chat, Who::Id(person), viewer, &actor.standing, now).await
}

/// What staff did, and what was done in public rooms. Only admins see roles given and reports
/// opened; a private room's log is its own.
#[utoipa::path(
    get,
    path = "/v1/moderation/audit",
    tag = "moderation",
    security(("session" = [])),
    params(AuditQuery),
    responses(
        (status = 200, description = "The platform's log, newest first", body = AuditLog),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "The person is not staff", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn platform_audit(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<AuditQuery>, QueryRejection>,
) -> Result<Json<AuditLog>, ApiError> {
    let chat = state.chat()?;
    let (_, actor) = staff(&state, chat, &headers).await?;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let records = chat
        .moderation
        .platform_audit(
            query.before(),
            AUDIT_PAGE + 1,
            actor.role == PlatformRole::Admin,
        )
        .await
        .map_err(unavailable)?;
    Ok(Json(AuditLog::new(records, false)))
}
