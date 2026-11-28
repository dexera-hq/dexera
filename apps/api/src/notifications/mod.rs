//! The notification center: what happened for a person, of three kinds. An alert that triggers
//! leaves an `alert` notification and one whose market is delisted while it runs a `delisting`
//! (`alerts`), and a chat message that mentions someone who can read its room leaves them a
//! `mention` (`chat`).
//! Each domain writes its kind through its own store, in the transaction of the change that
//! causes it; this module owns the records, the `NotificationStore` port that reads and tidies
//! them, the wire shapes and the routes.
//!
//! Every kind shares one increasing sequence of ids, so the alert stream sends each new
//! notification after its cursor, whatever its kind, to every open tab. Notifications copy what
//! they describe when they are written (an alert's definition; a room's name, the author's name
//! and picture and the start of the message), so they read the same after it changes. A deleted
//! message takes its mentions with it, and a deleted room every mention in it. Every operation
//! names the owner: one account never reads or changes another's notifications. Which kinds a
//! person sees is their client's choice.

pub mod store;

use std::{sync::Arc, time::Duration};

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    AppState,
    alerts::{AlertCondition, AlertMetric},
    auth,
    chat::{AuthorName, RoomName},
    clock::{Timestamp, days},
    error::{ApiError, ErrorResponse},
    market::InstrumentId,
    store::{AccountId, AlertId, AvatarId, MessageId, NotificationId, RoomId, StoreError},
};
use store::{
    AlertCause, AlertNotice, MentionNotice, Notice, NotificationKind, NotificationRecord,
    NotificationStore, Notifications, UnreadCounts,
};

/// Notifications listed at most, newest first.
pub const NOTIFICATION_PAGE: u32 = 50;
/// The daily cron deletes notifications older than this.
pub const NOTIFICATION_RETENTION: Duration = days(30);

/// Storage failures are logged by the adapter and reported as a notifications outage.
fn unavailable(_: StoreError) -> ApiError {
    ApiError::NotificationsUnavailable
}

/// The `kind` of an alert's notification.
#[derive(Debug, Clone, Copy, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
enum AlertKind {
    Alert,
}

/// The `kind` of a delisting.
#[derive(Debug, Clone, Copy, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
enum DelistingKind {
    Delisting,
}

/// The `kind` of a mention.
#[derive(Debug, Clone, Copy, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
enum MentionKind {
    Mention,
}

/// An alert triggered.
#[derive(Debug, Serialize, ToSchema)]
pub struct AlertNotification {
    // Inline, so each kind's schema states its own tag for the discriminator.
    #[schema(inline)]
    kind: AlertKind,
    id: NotificationId,
    /// Absent once the alert is deleted.
    #[serde(skip_serializing_if = "Option::is_none")]
    alert: Option<AlertId>,
    instrument: InstrumentId,
    metric: AlertMetric,
    condition: AlertCondition,
    level: f64,
    /// The value that triggered the alert.
    value: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(min_length = 1, max_length = 200)]
    message: Option<String>,
    created_at: Timestamp,
    read: bool,
}

/// A running alert's market was delisted: the alert keeps running and cannot trigger until the
/// market is listed again. Carries the alert's definition, as an alert notification does.
#[derive(Debug, Serialize, ToSchema)]
pub struct DelistingNotification {
    #[schema(inline)]
    kind: DelistingKind,
    id: NotificationId,
    /// Absent once the alert is deleted.
    #[serde(skip_serializing_if = "Option::is_none")]
    alert: Option<AlertId>,
    instrument: InstrumentId,
    metric: AlertMetric,
    condition: AlertCondition,
    level: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(min_length = 1, max_length = 200)]
    message: Option<String>,
    created_at: Timestamp,
    read: bool,
}

/// Who mentioned the person, as they appeared when they posted.
#[derive(Debug, Serialize, ToSchema)]
pub struct MentionAuthor {
    name: AuthorName,
    /// The profile picture the author showed. It may since have been replaced, and is then no
    /// longer served.
    #[serde(skip_serializing_if = "Option::is_none")]
    avatar: Option<AvatarId>,
}

/// Someone mentioned the person (`@username`) in a chat message, in a room the person can read.
#[derive(Debug, Serialize, ToSchema)]
pub struct MentionNotification {
    #[schema(inline)]
    kind: MentionKind,
    id: NotificationId,
    room: RoomId,
    room_name: RoomName,
    /// The message, in the room's history.
    message: MessageId,
    author: MentionAuthor,
    /// The message as one line: runs of whitespace become single spaces, and a longer message
    /// is cut with a trailing `…`.
    // Utoipa takes literal limits; a test holds this one to the constant.
    #[schema(min_length = 1, max_length = 140)]
    excerpt: String,
    created_at: Timestamp,
    read: bool,
}

/// A notification, as the notification center lists it and the alert stream sends it. `kind`
/// tells which.
#[derive(Debug, Serialize, ToSchema)]
#[serde(untagged)]
#[schema(discriminator(
    property_name = "kind",
    mapping(
        ("alert" = "#/components/schemas/AlertNotification"),
        ("mention" = "#/components/schemas/MentionNotification"),
        ("delisting" = "#/components/schemas/DelistingNotification")
    )
))]
pub enum Notification {
    Alert(AlertNotification),
    Mention(MentionNotification),
    Delisting(DelistingNotification),
}

impl From<NotificationRecord> for Notification {
    fn from(record: NotificationRecord) -> Self {
        let NotificationRecord {
            id,
            notice,
            created_at,
            read,
        } = record;
        match notice {
            Notice::Alert(AlertNotice {
                alert,
                instrument,
                metric,
                condition,
                level,
                cause: AlertCause::Triggered(value),
                message,
            }) => Self::Alert(AlertNotification {
                kind: AlertKind::Alert,
                id,
                alert,
                instrument,
                metric,
                condition,
                level,
                value,
                message,
                created_at,
                read,
            }),
            Notice::Alert(AlertNotice {
                alert,
                instrument,
                metric,
                condition,
                level,
                cause: AlertCause::Delisted,
                message,
            }) => Self::Delisting(DelistingNotification {
                kind: DelistingKind::Delisting,
                id,
                alert,
                instrument,
                metric,
                condition,
                level,
                message,
                created_at,
                read,
            }),
            Notice::Mention(MentionNotice {
                room,
                room_name,
                message,
                author_name,
                author_avatar,
                excerpt,
            }) => Self::Mention(MentionNotification {
                kind: MentionKind::Mention,
                id,
                room,
                room_name,
                message,
                author: MentionAuthor {
                    name: author_name,
                    avatar: author_avatar,
                },
                excerpt,
                created_at,
                read,
            }),
        }
    }
}

/// Unread notifications of each kind, over all of the person's, including any past the page.
#[derive(Debug, Serialize, ToSchema)]
pub struct NotificationCounts {
    #[schema(minimum = 0)]
    alert: u32,
    #[schema(minimum = 0)]
    mention: u32,
    #[schema(minimum = 0)]
    delisting: u32,
}

impl From<UnreadCounts> for NotificationCounts {
    fn from(counts: UnreadCounts) -> Self {
        Self {
            alert: counts.alert,
            mention: counts.mention,
            delisting: counts.delisting,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct NotificationList {
    /// Newest first, every kind.
    // Utoipa takes literal limits; a test holds them to the constants.
    #[schema(max_items = 50)]
    notifications: Vec<Notification>,
    unread: NotificationCounts,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct NotificationUpdate {
    read: bool,
}

/// Kinds of notification to act on together: the ones the person sees, so those they turned off
/// stay as they are.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct NotificationKinds {
    /// Kinds repeated count once.
    // Utoipa takes literal limits; a test holds the most to the kinds there are.
    #[schema(min_items = 1, max_items = 3)]
    kinds: Vec<NotificationKind>,
}

/// Marks every notification of the listed kinds read or unread.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct NotificationKindsUpdate {
    read: bool,
    /// Kinds repeated count once.
    #[schema(min_items = 1, max_items = 3)]
    kinds: Vec<NotificationKind>,
}

/// The kinds a request lists, each once; none, or more entries than there are kinds, is
/// malformed.
fn kinds_of(kinds: Vec<NotificationKind>) -> Result<Vec<NotificationKind>, ApiError> {
    if kinds.is_empty() || kinds.len() > NotificationKind::ALL.len() {
        return Err(ApiError::InvalidRequest);
    }
    Ok(NotificationKind::ALL
        .iter()
        .copied()
        .filter(|kind| kinds.contains(kind))
        .collect())
}

/// A notification id from a path; anything else names no notification.
fn notification_id(value: &str) -> Result<NotificationId, ApiError> {
    NotificationId::parse(value).ok_or(ApiError::UnknownNotification)
}

/// Lists the newest notifications of every kind and counts the unread ones of each.
#[utoipa::path(
    get,
    path = "/v1/notifications",
    tag = "notifications",
    security(("session" = [])),
    responses(
        (status = 200, description = "The newest notifications", body = NotificationList),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Notifications are unavailable", body = ErrorResponse)
    )
)]
pub async fn list_notifications(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<NotificationList>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let page = state
        .notifications()?
        .notifications(owner, NOTIFICATION_PAGE)
        .await
        .map_err(unavailable)?;
    Ok(Json(NotificationList {
        notifications: page.notifications.into_iter().map(Into::into).collect(),
        unread: page.unread.into(),
    }))
}

/// Marks the owner's notifications `which` names.
async fn mark(
    state: &AppState,
    owner: AccountId,
    which: Notifications<'_>,
    read: bool,
) -> Result<StatusCode, ApiError> {
    let now = state.services()?.clock.now();
    if state
        .notifications()?
        .mark_read(owner, which, read, now)
        .await
        .map_err(unavailable)?
    {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::UnknownNotification)
    }
}

/// Marks every notification of the listed kinds read or unread.
#[utoipa::path(
    patch,
    path = "/v1/notifications",
    tag = "notifications",
    security(("session" = [])),
    request_body = NotificationKindsUpdate,
    responses(
        (status = 204, description = "Every notification of the kinds was marked"),
        (status = 400, description = "Malformed request, no kinds or too many", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Notifications are unavailable", body = ErrorResponse)
    )
)]
pub async fn mark_notifications(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<NotificationKindsUpdate>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let kinds = kinds_of(body.kinds)?;
    mark(&state, owner, Notifications::Of(&kinds), body.read).await
}

/// Deletes the notifications of the listed kinds already read.
#[utoipa::path(
    post,
    path = "/v1/notifications/clear",
    tag = "notifications",
    security(("session" = [])),
    request_body = NotificationKinds,
    responses(
        (status = 204, description = "Read notifications of the kinds were deleted"),
        (status = 400, description = "Malformed request, no kinds or too many", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Notifications are unavailable", body = ErrorResponse)
    )
)]
pub async fn clear_notifications(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<NotificationKinds>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let kinds = kinds_of(body.kinds)?;
    state
        .notifications()?
        .delete_read(owner, &kinds)
        .await
        .map_err(unavailable)?;
    Ok(StatusCode::NO_CONTENT)
}

/// Marks one notification read or unread.
#[utoipa::path(
    patch,
    path = "/v1/notifications/{notification}",
    tag = "notifications",
    security(("session" = [])),
    params(("notification" = NotificationId, Path, description = "The notification")),
    request_body = NotificationUpdate,
    responses(
        (status = 204, description = "The notification was marked"),
        (status = 400, description = "Malformed request", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such notification of the person's", body = ErrorResponse),
        (status = 503, description = "Notifications are unavailable", body = ErrorResponse)
    )
)]
pub async fn mark_notification(
    Path(notification): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<NotificationUpdate>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let id = notification_id(&notification)?;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    mark(&state, owner, Notifications::One(id), body.read).await
}

/// Deletes one notification.
#[utoipa::path(
    delete,
    path = "/v1/notifications/{notification}",
    tag = "notifications",
    security(("session" = [])),
    params(("notification" = NotificationId, Path, description = "The notification")),
    responses(
        (status = 204, description = "The notification was deleted"),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such notification of the person's", body = ErrorResponse),
        (status = 503, description = "Notifications are unavailable", body = ErrorResponse)
    )
)]
pub async fn delete_notification(
    Path(notification): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let id = notification_id(&notification)?;
    if state
        .notifications()?
        .delete_notification(owner, id)
        .await
        .map_err(unavailable)?
    {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::UnknownNotification)
    }
}

/// Removes notifications past their retention. Run by the daily cron.
pub async fn delete_stale(
    store: &Arc<dyn NotificationStore>,
    now: Timestamp,
) -> Result<(), StoreError> {
    store.delete_stale(now - NOTIFICATION_RETENTION).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{alerts, auth::credentials::Username, chat};

    /// Utoipa needs literal limits, so the contract is checked against the constants here.
    #[test]
    fn the_contract_states_the_notification_limits() {
        let document = serde_json::to_value(crate::openapi()).unwrap();
        let schemas = &document["components"]["schemas"];
        assert_eq!(
            schemas["NotificationList"]["properties"]["notifications"]["maxItems"],
            NOTIFICATION_PAGE
        );
        for name in ["AlertNotification", "DelistingNotification"] {
            assert_eq!(
                schemas[name]["properties"]["message"]["maxLength"],
                alerts::MAX_MESSAGE_CHARS,
                "{name}"
            );
        }
        for (name, property) in [
            ("NotificationKinds", "kinds"),
            ("NotificationKindsUpdate", "kinds"),
        ] {
            assert_eq!(
                schemas[name]["properties"][property]["maxItems"],
                NotificationKind::ALL.len(),
                "{name}"
            );
        }
        let mention = &schemas["MentionNotification"]["properties"];
        assert_eq!(mention["excerpt"]["maxLength"], chat::MENTION_EXCERPT_CHARS);
        assert_eq!(
            schemas["MentionAuthor"]["properties"]["name"]["$ref"],
            "#/components/schemas/AuthorName"
        );
    }

    /// Each kind states its own tag, so validators pick the branch by `kind`.
    #[test]
    fn notifications_are_a_union_told_apart_by_kind() {
        let document = serde_json::to_value(crate::openapi()).unwrap();
        let schemas = &document["components"]["schemas"];
        let union = &schemas["Notification"];
        assert_eq!(union["discriminator"]["propertyName"], "kind");
        // Every stored kind is a branch tagged with its name, and has an unread count.
        for kind in NotificationKind::ALL {
            let name = match kind {
                NotificationKind::Alert => "AlertNotification",
                NotificationKind::Mention => "MentionNotification",
                NotificationKind::Delisting => "DelistingNotification",
            };
            let kind = kind.as_str();
            assert!(
                schemas["NotificationCounts"]["properties"][kind].is_object(),
                "{kind}"
            );
            let reference = format!("#/components/schemas/{name}");
            assert_eq!(union["discriminator"]["mapping"][kind], reference.as_str());
            assert!(
                union["oneOf"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|branch| branch["$ref"] == reference.as_str()),
                "{name}"
            );
            assert_eq!(
                schemas[name]["properties"]["kind"]["enum"],
                serde_json::json!([kind])
            );
            assert!(
                schemas[name]["required"]
                    .as_array()
                    .unwrap()
                    .contains(&serde_json::json!("kind"))
            );
        }
        let record = NotificationRecord {
            id: NotificationId::new(7).unwrap(),
            notice: Notice::Mention(MentionNotice {
                room: RoomId::new(),
                room_name: RoomName::parse("Lobby").unwrap(),
                message: MessageId::new(3).unwrap(),
                author_name: Username::parse("maya_chen").unwrap().into(),
                author_avatar: None,
                excerpt: "@ada look".into(),
            }),
            created_at: Timestamp::from_unix_ms(1),
            read: false,
        };
        let wire = serde_json::to_value(Notification::from(record)).unwrap();
        assert_eq!(wire["kind"], "mention");
        assert_eq!(wire["author"], serde_json::json!({ "name": "maya_chen" }));
    }
}
