//! Reporting messages, people and rooms, the staff's queue, and what a room's moderators see of it.
//!
//! A report keeps a copy of the message, so deleting it does not destroy the evidence. Everyone
//! reporting the same thing while it is open joins one report. Who reported it is for staff alone,
//! and never for the person reported or whoever owns the room. From a private room staff see the
//! reported message and nothing around it.

use std::time::Duration;

use axum::{
    Json,
    extract::{Path, Query, State, rejection::JsonRejection, rejection::QueryRejection},
    http::{HeaderMap, StatusCode},
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use super::{
    AuditAction, Deed, decide,
    platform::staff,
    reason,
    room::{person_id, viewer_in},
    standing::{Rank, Refusal},
    store::{Effect, Who},
    unavailable,
};
use crate::{
    AppState, auth,
    chat::{AuthorName, RoomMessage, author_name, message_id, room_id},
    clock::{Timestamp, days},
    error::{ApiError, ErrorResponse},
    limits::{Action, Exact, Full, Window},
    schema::wire_enum,
    store::{AccountId, MessageId, RoomId, StoreResult},
};

pub const MAX_NOTE_CHARS: usize = 500;
/// A closed report is deleted this long after it was closed, with its copy and who made it.
pub const REPORT_RETENTION: Duration = days(90);
/// Any report is deleted this long after it was made.
pub const MAX_REPORT_AGE: Duration = days(365);
/// Reports on a page of the queue, and of a room's moderators.
pub const REPORT_PAGE: u32 = 25;
/// People listed as having made one report; the rest are only counted.
pub const MAX_REPORTERS: u32 = 20;
/// Opening a report again within this long records nothing more.
pub const VIEW_RECORDED_FOR: Duration = Duration::from_secs(60 * 60);
/// Messages shown on each side of a reported one, in a public room.
pub const REPORT_CONTEXT: u32 = 5;

wire_enum!(
    ReportKind {
        Message = "message",
        Person = "person",
        Room = "room",
    }
);

wire_enum!(
    /// Why something is reported.
    ReportReason {
        Spam = "spam",
        Scam = "scam",
        Harassment = "harassment",
        Hate = "hate",
        Sexual = "sexual",
        Violence = "violence",
        Illegal = "illegal",
        /// Pretends to be someone else, such as Dexera.
        Impersonation = "impersonation",
        Other = "other",
    }
);

wire_enum!(
    ReportStatus {
        Open = "open",
        /// Something was done about it.
        Resolved = "resolved",
        /// There was nothing to do.
        Dismissed = "dismissed",
    }
);

wire_enum!(
    ReportAction {
        Resolve = "resolve",
        Dismiss = "dismiss",
        Reopen = "reopen",
        /// Deletes the reported message, in a private room too, and leaves the report open.
        DeleteMessage = "delete_message",
    }
);

/// What is reported.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Subject {
    Message(MessageId),
    Person(AccountId),
    Room,
}

impl Subject {
    pub fn kind(&self) -> ReportKind {
        match self {
            Self::Message(_) => ReportKind::Message,
            Self::Person(_) => ReportKind::Person,
            Self::Room => ReportKind::Room,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewReport {
    pub subject: Subject,
    /// Where it is, or where the person was met.
    pub room: RoomId,
    pub by: AccountId,
    pub reason: ReportReason,
    pub note: Option<String>,
    pub at: Timestamp,
}

impl NewReport {
    /// What reports of the same thing share.
    pub fn key(&self) -> String {
        match self.subject {
            Subject::Message(id) => format!("message:{id}"),
            Subject::Person(id) => format!("person:{id}"),
            Subject::Room => format!("room:{}", self.room),
        }
    }
}

/// What became of a report.
#[derive(Debug, Clone, Copy)]
pub enum Filed {
    /// Stored, joined to one that is open, or already made by this person.
    Done,
    Refused(Full),
    /// Nothing there that this person could report.
    NotThere,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReportRecord {
    pub id: i64,
    pub kind: ReportKind,
    pub room: Option<RoomId>,
    pub room_name: Option<String>,
    pub private: bool,
    pub message: Option<MessageId>,
    pub person: AccountId,
    pub person_name: Option<String>,
    pub body: Option<String>,
    pub sent_at: Option<Timestamp>,
    pub status: ReportStatus,
    pub reports: u32,
    pub reasons: Vec<ReportReason>,
    pub handled_by: Option<String>,
    pub handled_at: Option<Timestamp>,
    pub note: Option<String>,
    pub created_at: Timestamp,
    /// Whether the message is still there.
    pub there: bool,
    /// Whether the reader owns the room, and must not learn who reported.
    pub own_room: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReporterRecord {
    pub account: AccountId,
    pub name: Option<String>,
    pub reason: ReportReason,
    pub note: Option<String>,
    pub at: Timestamp,
}

/// Something staff did about a report, decided on `seen`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Handling {
    pub report: i64,
    pub action: AuditAction,
    pub authority: Rank,
    pub by: AccountId,
    pub seen: String,
    pub from: ReportStatus,
    /// What it becomes; none when it was only read.
    pub to: Option<ReportStatus>,
    pub note: Option<String>,
    pub at: Timestamp,
}

/// Persistence for reports. D1 in Workers, memory in tests.
#[async_trait::async_trait]
pub trait ReportStore: Send + Sync {
    /// Stores the report with a copy of what it is about, joining one that is open, in one step
    /// that checks the person can see it and `window`.
    async fn file(&self, report: &NewReport, window: Window) -> StoreResult<Filed>;
    async fn queue(
        &self,
        viewer: AccountId,
        closed: bool,
        before: i64,
        limit: u32,
    ) -> StoreResult<Vec<ReportRecord>>;
    /// One report, unless it is about the viewer.
    async fn report(&self, viewer: AccountId, id: i64) -> StoreResult<Option<ReportRecord>>;
    async fn reporters(&self, id: i64, limit: u32) -> StoreResult<Vec<ReporterRecord>>;
    /// Open reports of messages in the room, about people below `rank`.
    async fn in_room(
        &self,
        viewer: AccountId,
        room: RoomId,
        rank: Rank,
        limit: u32,
    ) -> StoreResult<Vec<ReportRecord>>;
    /// Records what was done and does it, while the report and the person stand as decided on.
    /// False when they do not; reading a report again within the hour records nothing more.
    async fn handle(&self, handling: &Handling) -> StoreResult<bool>;
    /// Up to `around` messages on each side of the message, with it, oldest first, without deleted
    /// ones.
    async fn context(
        &self,
        room: RoomId,
        message: MessageId,
        viewer: AccountId,
        around: u32,
    ) -> StoreResult<Vec<crate::chat::store::MessageRecord>>;
    /// Deletes reports closed before the first time, or made before the second.
    async fn expire(&self, closed_before: Timestamp, made_before: Timestamp) -> StoreResult<()>;
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ReportRequest {
    kind: ReportKind,
    /// The room, the message's room, or the room the person was met in.
    room: RoomId,
    /// For a message.
    #[serde(default)]
    message: Option<MessageId>,
    /// For a person.
    #[serde(default)]
    person: Option<AccountId>,
    reason: ReportReason,
    #[serde(default)]
    #[schema(max_length = 500)]
    note: Option<String>,
}

/// A report as those who handle it see it.
#[derive(Debug, Serialize, ToSchema)]
pub struct Report {
    #[schema(minimum = 1)]
    id: i64,
    kind: ReportKind,
    status: ReportStatus,
    /// Absent when the person was met in a private room.
    #[serde(skip_serializing_if = "Option::is_none")]
    room: Option<String>,
    /// The room, when it is public and the report is about it or a message there.
    #[serde(skip_serializing_if = "Option::is_none")]
    room_id: Option<RoomId>,
    private: bool,
    /// Whom it is about: the author, the person, or the room's owner.
    person: AuthorName,
    person_id: AccountId,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<MessageId>,
    /// The message as it was first reported. In the queue, absent for a private room: it is shown
    /// once the report is opened, which is recorded.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(max_length = 1000)]
    body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sent_at_ms: Option<Timestamp>,
    /// Whether the message is still in the room.
    message_there: bool,
    #[schema(minimum = 1)]
    reports: u32,
    #[schema(max_items = 9)]
    reasons: Vec<ReportReason>,
    created_at_ms: Timestamp,
    #[serde(skip_serializing_if = "Option::is_none")]
    handled_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    handled_at_ms: Option<Timestamp>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(max_length = 200)]
    note: Option<String>,
}

impl Report {
    fn new(record: ReportRecord, opened: bool) -> Self {
        let public = !record.private;
        let name = record
            .person_name
            .map_or_else(|| author_name(None, &record.person), AuthorName::trusted);
        Self {
            id: record.id,
            kind: record.kind,
            status: record.status,
            room: record.room_name,
            room_id: record.room.filter(|_| public),
            private: record.private,
            person: name,
            person_id: record.person,
            message: record.message.filter(|_| public || opened),
            body: record.body.filter(|_| public || opened),
            sent_at_ms: record.sent_at,
            message_there: record.there,
            reports: record.reports,
            reasons: record.reasons,
            created_at_ms: record.created_at,
            handled_by: record.handled_by,
            handled_at_ms: record.handled_at,
            note: record.note,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ReportPage {
    /// Newest first.
    #[schema(max_items = 25)]
    reports: Vec<Report>,
    has_more: bool,
}

/// Someone who reported it.
#[derive(Debug, Serialize, ToSchema)]
pub struct Reporter {
    name: AuthorName,
    reason: ReportReason,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(max_length = 500)]
    note: Option<String>,
    at_ms: Timestamp,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ReportDetail {
    report: Report,
    /// Who reported it; nobody when the viewer owns the room.
    #[schema(max_items = 20)]
    reporters: Vec<Reporter>,
    /// The conversation around the message, oldest first. Empty for a private room.
    #[schema(max_items = 11)]
    context: Vec<RoomMessage>,
    /// Whether the viewer may delete the message.
    may_delete: bool,
    /// Whether the viewer may suspend the person, or end it.
    may_suspend: bool,
    suspended: bool,
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct QueueQuery {
    /// Closed reports rather than open ones.
    #[serde(default)]
    closed: bool,
    /// Only reports older than this id.
    #[param(minimum = 1)]
    before: Option<i64>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ReportActionRequest {
    action: ReportAction,
    /// Kept with the report and in the log. One line.
    #[serde(default)]
    #[schema(max_length = 200)]
    note: Option<String>,
}

/// A report id from a path; anything else names none.
fn report_id(value: &str) -> Result<i64, ApiError> {
    // An id counted up by storage, as messages' are.
    message_id(value)
        .map(i64::from)
        .map_err(|_| ApiError::UnknownReport)
}

/// Reports a message, a person or a room to Dexera. Reporting the same again changes nothing.
#[utoipa::path(
    post,
    path = "/v1/chat/reports",
    tag = "moderation",
    security(("session" = [])),
    request_body = ReportRequest,
    responses(
        (status = 204, description = "The report was made"),
        (status = 400, description = "Malformed request, or something of one's own", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "Nothing there that the person can see", body = ErrorResponse),
        (status = 429, description = "Too many reports", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn file_report(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<ReportRequest>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let subject = match (body.kind, body.message, body.person) {
        (ReportKind::Message, Some(message), None) => Subject::Message(message),
        (ReportKind::Person, None, Some(person)) if person != viewer => Subject::Person(person),
        (ReportKind::Room, None, None) => Subject::Room,
        _ => return Err(ApiError::InvalidRequest),
    };
    let note = body.note.as_deref().unwrap_or_default().trim();
    if note.chars().count() > MAX_NOTE_CHARS {
        return Err(ApiError::InvalidRequest);
    }
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    let room = chat.open_room(body.room, viewer).await?;
    if subject == Subject::Room && room.owner == viewer {
        return Err(ApiError::InvalidRequest);
    }
    let report = NewReport {
        subject,
        room: body.room,
        by: viewer,
        reason: body.reason,
        note: (!note.is_empty()).then(|| note.to_owned()),
        at: now,
    };
    let filed = chat
        .reports
        .file(&report, Window::new(Exact::FileReport, now))
        .await
        .map_err(unavailable)?;
    match filed {
        Filed::Done => {
            tracing::info!(kind = subject.kind().as_str(), "chat_reported");
            Ok(StatusCode::NO_CONTENT)
        }
        Filed::Refused(full) => Err(full.refusal(now)),
        Filed::NotThere => Err(match subject {
            Subject::Message(_) => ApiError::UnknownMessage,
            Subject::Person(_) => ApiError::UnknownPerson,
            Subject::Room => ApiError::UnknownRoom,
        }),
    }
}

/// The staff's queue.
#[utoipa::path(
    get,
    path = "/v1/moderation/reports",
    tag = "moderation",
    security(("session" = [])),
    params(QueueQuery),
    responses(
        (status = 200, description = "Reports, newest first", body = ReportPage),
        (status = 400, description = "Malformed query", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "The person is not staff", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn list_reports(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<QueueQuery>, QueryRejection>,
) -> Result<Json<ReportPage>, ApiError> {
    let chat = state.chat()?;
    let (viewer, _) = staff(&state, chat, &headers).await?;
    let Query(query) = query.map_err(|_| ApiError::InvalidRequest)?;
    let before = query.before.unwrap_or(i64::from(u32::MAX) << 20);
    let records = chat
        .reports
        .queue(viewer, query.closed, before, REPORT_PAGE + 1)
        .await
        .map_err(unavailable)?;
    Ok(Json(page(records, false)))
}

fn page(mut records: Vec<ReportRecord>, opened: bool) -> ReportPage {
    let has_more = records.len() > REPORT_PAGE as usize;
    records.truncate(REPORT_PAGE as usize);
    ReportPage {
        reports: records
            .into_iter()
            .map(|record| Report::new(record, opened))
            .collect(),
        has_more,
    }
}

/// One report with who made it and, in a public room, the conversation around it. Opening it is
/// recorded.
#[utoipa::path(
    get,
    path = "/v1/moderation/reports/{report}",
    tag = "moderation",
    security(("session" = [])),
    params(("report" = i64, Path, description = "The report")),
    responses(
        (status = 200, description = "The report", body = ReportDetail),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such report, one about the viewer, or the viewer is not staff", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn get_report(
    Path(report): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<ReportDetail>, ApiError> {
    let chat = state.chat()?;
    let (viewer, actor) = staff(&state, chat, &headers).await?;
    let id = report_id(&report)?;
    let now = state.services()?.clock.now();
    let record = chat
        .reports
        .report(viewer, id)
        .await
        .map_err(unavailable)?
        .ok_or(ApiError::UnknownReport)?;
    // Recorded before anything of it is answered: without the record, nothing is.
    let handling = Handling {
        report: id,
        action: AuditAction::ViewReport,
        authority: actor.platform_power(now),
        by: viewer,
        seen: actor.seen().to_owned(),
        from: record.status,
        to: None,
        note: None,
        at: now,
    };
    if !chat.reports.handle(&handling).await.map_err(unavailable)? {
        return Err(ApiError::UnknownReport);
    }
    let reporters = if record.own_room {
        Vec::new()
    } else {
        chat.reports
            .reporters(id, MAX_REPORTERS)
            .await
            .map_err(unavailable)?
    };
    let context = match (record.private, record.room, record.message) {
        (false, Some(room), Some(message)) => chat
            .reports
            .context(room, message, viewer, REPORT_CONTEXT)
            .await
            .map_err(unavailable)?,
        _ => Vec::new(),
    };
    let target = chat
        .moderation
        .person(Who::Id(record.person), None)
        .await
        .map_err(unavailable)?
        .map(|person| person.standing);
    let suspended = target
        .as_ref()
        .is_some_and(|target| target.suspended_until(now).is_some());
    let may_suspend = target.as_ref().is_some_and(|target| {
        super::standing::may_suspend(!suspended, &actor, target, record.person == viewer, now)
            .is_ok()
    });
    let may_delete = record.there
        && target
            .as_ref()
            .is_some_and(|target| actor.platform_power(now) > target.role.into());
    Ok(Json(ReportDetail {
        report: Report::new(record, true),
        reporters: reporters
            .into_iter()
            .map(|reporter| Reporter {
                name: reporter
                    .name
                    .map_or_else(|| author_name(None, &reporter.account), AuthorName::trusted),
                reason: reporter.reason,
                note: reporter.note,
                at_ms: reporter.at,
            })
            .collect(),
        context: context
            .into_iter()
            // Staff read the conversation as it was, whomever they blocked themselves.
            .map(|message| RoomMessage::new(message.unblocked(), viewer, Rank::Member))
            .collect(),
        may_delete,
        may_suspend,
        suspended,
    }))
}

/// Closes a report, reopens it, or deletes the message it is about.
#[utoipa::path(
    post,
    path = "/v1/moderation/reports/{report}/actions",
    tag = "moderation",
    security(("session" = [])),
    params(("report" = i64, Path, description = "The report")),
    request_body = ReportActionRequest,
    responses(
        (status = 200, description = "The report, as it now is", body = Report),
        (status = 400, description = "Malformed request", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "The viewer stands too low for it", body = ErrorResponse),
        (status = 404, description = "No such report, one about the viewer, or the viewer is not staff", body = ErrorResponse),
        (status = 409, description = "Already so, or another report of it is open", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn act_on_report(
    Path(report): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<ReportActionRequest>, JsonRejection>,
) -> Result<Json<Report>, ApiError> {
    let chat = state.chat()?;
    let (viewer, actor) = staff(&state, chat, &headers).await?;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let id = report_id(&report)?;
    let note = reason(body.note.as_deref())?;
    let now = state.services()?.clock.now();
    let find = async || {
        chat.reports
            .report(viewer, id)
            .await
            .map_err(unavailable)?
            .ok_or(ApiError::UnknownReport)
    };
    let record = find().await?;
    let to = match body.action {
        ReportAction::Resolve => ReportStatus::Resolved,
        ReportAction::Dismiss => ReportStatus::Dismissed,
        ReportAction::Reopen => ReportStatus::Open,
        ReportAction::DeleteMessage => {
            let (Some(room), Some(message)) = (record.room, record.message) else {
                return Err(ApiError::InvalidRequest);
            };
            let deed = Deed {
                action: AuditAction::DeleteMessage,
                actor: viewer,
                target: record.person,
                room: Some(room),
                // The platform decides: staff need not be in the room.
                in_room: false,
                message: Some(message),
                report: Some(id),
                reason: note,
                until: None,
                detail: None,
            };
            decide(&state, chat, deed, |actor, target, now| {
                let power = actor.platform_power(now);
                if power >= Rank::StaffModerator && power > target.role.into() {
                    Ok((power, Effect::DeleteMessage(message)))
                } else {
                    Err(Refusal::Forbidden)
                }
            })
            .await?;
            return Ok(Json(Report::new(find().await?, true)));
        }
    };
    if (to == ReportStatus::Open) == (record.status == ReportStatus::Open) {
        return Err(ApiError::AlreadySo);
    }
    state.spend(Action::Moderate, viewer, 1)?;
    let handling = Handling {
        report: id,
        action: if to == ReportStatus::Open {
            AuditAction::ReopenReport
        } else {
            AuditAction::CloseReport
        },
        authority: actor.platform_power(now),
        by: viewer,
        seen: actor.seen().to_owned(),
        from: record.status,
        to: Some(to),
        note,
        at: now,
    };
    if !chat.reports.handle(&handling).await.map_err(unavailable)? {
        return Err(ApiError::AlreadySo);
    }
    tracing::info!(action = body.action.as_str(), "chat_report_handled");
    Ok(Json(Report::new(find().await?, true)))
}

/// Open reports of messages in the room, for its owner, its moderators and, when it is public,
/// staff: about people below them, and without who made them.
#[utoipa::path(
    get,
    path = "/v1/chat/rooms/{room}/reports",
    tag = "moderation",
    security(("session" = [])),
    params(("room" = RoomId, Path, description = "The room")),
    responses(
        (status = 200, description = "Open reports, newest first", body = ReportPage),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 403, description = "The viewer stands too low for it", body = ErrorResponse),
        (status = 404, description = "No such room, or a private room the viewer is not in", body = ErrorResponse),
        (status = 503, description = "Chat is unavailable", body = ErrorResponse)
    )
)]
pub async fn room_reports(
    Path(room): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<ReportPage>, ApiError> {
    let viewer = auth::authenticate(&state, &headers).await?.account.id;
    let room = room_id(&room)?;
    let now = state.services()?.clock.now();
    let chat = state.chat()?;
    let power = viewer_in(chat, room, viewer).await?.power(now);
    if power == Rank::Member {
        return Err(ApiError::NotAllowed);
    }
    let records = chat
        .reports
        .in_room(viewer, room, power, REPORT_PAGE + 1)
        .await
        .map_err(unavailable)?;
    let mut page = page(records, true);
    for report in &mut page.reports {
        // What people said about each other, beyond that it was reported, is the staff's.
        report.handled_by = None;
        report.note = None;
    }
    Ok(Json(page))
}

/// Deletes reports past their retention. Run by the daily cron.
pub async fn expire(store: &dyn ReportStore, now: Timestamp) -> StoreResult<()> {
    store
        .expire(now - REPORT_RETENTION, now - MAX_REPORT_AGE)
        .await
}

/// A person named in a path, for the block routes.
pub(super) fn person(value: &str) -> Result<AccountId, ApiError> {
    person_id(value)
}
