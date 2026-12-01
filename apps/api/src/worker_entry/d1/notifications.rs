//! Notifications in D1.

use async_trait::async_trait;
use serde::Deserialize;
use worker::wasm_bindgen::JsValue;

use super::{D1Store, avatar, failed, number, stored, text, time};
use crate::{
    alerts::{AlertCondition, AlertMetric},
    chat::{AuthorName, RoomName},
    clock::Timestamp,
    market::InstrumentId,
    notifications::store::{
        AlertCause, AlertNotice, MentionNotice, Notice, NotificationKind, NotificationPage,
        NotificationRecord, NotificationStore, Notifications, UnreadCounts,
    },
    sql,
    store::{AccountId, AlertId, MessageId, NotificationId, RoomId, StoreError, StoreResult},
};

/// A notification row: the columns of its `kind` are set, the others null.
#[derive(Deserialize)]
pub(super) struct NotificationRow {
    id: i64,
    kind: String,
    alert_id: Option<String>,
    instrument: Option<String>,
    metric: Option<String>,
    condition: Option<String>,
    level: Option<f64>,
    value: Option<f64>,
    message: Option<String>,
    room_id: Option<String>,
    message_id: Option<i64>,
    author_name: Option<String>,
    author_avatar: Option<String>,
    room_name: Option<String>,
    excerpt: Option<String>,
    created_at: i64,
    read_at: Option<i64>,
}

/// Leaves out mentions by people the owner (`?1`) blocked since. Those blocked before left none.
macro_rules! unblocked {
    () => {
        "(message_id IS NULL OR NOT EXISTS (SELECT 1 FROM chat_messages AS said \
           JOIN chat_blocks AS b ON b.owner_id = ?1 AND b.blocked_id = said.author_id \
           WHERE said.id = notifications.message_id))"
    };
}

/// A column its kind always sets.
fn required<T>(value: Option<T>) -> StoreResult<T> {
    value.ok_or_else(|| {
        tracing::error!(operation = "notifications", "d1_unreadable");
        StoreError
    })
}

impl NotificationRow {
    /// The record. Reads select only the kinds this version knows (`known_kinds`).
    fn into_record(self) -> StoreResult<NotificationRecord> {
        let kind = stored(&self.kind, NotificationKind::parse)?;
        let notice = match kind {
            NotificationKind::Alert | NotificationKind::Delisting => Notice::Alert(AlertNotice {
                alert: self
                    .alert_id
                    .as_deref()
                    .map(AlertId::from_stored)
                    .transpose()?,
                instrument: stored(&required(self.instrument)?, InstrumentId::parse)?,
                metric: stored(&required(self.metric)?, AlertMetric::parse)?,
                condition: stored(&required(self.condition)?, AlertCondition::parse)?,
                level: required(self.level)?,
                cause: if kind == NotificationKind::Delisting {
                    AlertCause::Delisted
                } else {
                    AlertCause::Triggered(required(self.value)?)
                },
                message: self.message,
            }),
            NotificationKind::Mention => Notice::Mention(MentionNotice {
                room: RoomId::from_stored(&required(self.room_id)?)?,
                room_name: RoomName::from_stored(required(self.room_name)?),
                message: MessageId::from_stored(required(self.message_id)?)?,
                author_name: AuthorName::trusted(required(self.author_name)?),
                author_avatar: avatar(self.author_avatar)?,
                excerpt: required(self.excerpt)?,
            }),
        };
        Ok(NotificationRecord {
            id: NotificationId::from_stored(self.id)?,
            notice,
            created_at: Timestamp::from_unix_ms(self.created_at),
            read: self.read_at.is_some(),
        })
    }
}

/// `kinds` as a JSON array of wire names, for `kind IN (SELECT value FROM json_each(?))`.
fn kinds(kinds: &[NotificationKind]) -> JsValue {
    let names: serde_json::Value = kinds.iter().map(|kind| kind.as_str()).collect();
    text(&names.to_string())
}

/// Every kind this version knows. Reads select only these, so a row written by a newer version
/// is passed over by every read, and a stream's cursor never waits on it.
pub(super) fn known_kinds() -> JsValue {
    kinds(NotificationKind::ALL)
}

#[derive(Deserialize)]
struct KindCountRow {
    kind: String,
    count: u32,
}

pub(super) fn notification_records(
    rows: Vec<NotificationRow>,
) -> StoreResult<Vec<NotificationRecord>> {
    rows.into_iter().map(NotificationRow::into_record).collect()
}

#[async_trait]
impl NotificationStore for D1Store {
    async fn notifications(&self, owner: AccountId, limit: u32) -> StoreResult<NotificationPage> {
        let owner = text(&owner.to_string());
        let results = self
            .batch(
                "notifications",
                vec![
                    (
                        concat!(
                            "SELECT ",
                            sql::notification_columns!(),
                            " FROM notifications \
                             WHERE owner_id = ?1 AND kind IN (SELECT value FROM json_each(?3)) AND ",
                            unblocked!(),
                            " ORDER BY id DESC LIMIT ?2"
                        ),
                        vec![owner.clone(), JsValue::from(limit), known_kinds()],
                    ),
                    (
                        concat!(
                            "SELECT kind, COUNT(*) AS count FROM notifications \
                             WHERE owner_id = ?1 AND read_at IS NULL AND ",
                            unblocked!(),
                            " GROUP BY kind"
                        ),
                        vec![owner],
                    ),
                ],
            )
            .await?;
        let [page, unread] = results.as_slice() else {
            return Err(StoreError);
        };
        let mut counts = UnreadCounts::default();
        for row in unread
            .results::<KindCountRow>()
            .map_err(failed("notifications"))?
        {
            if let Some(kind) = NotificationKind::parse(&row.kind) {
                *counts.of(kind) = row.count;
            }
        }
        Ok(NotificationPage {
            notifications: notification_records(page.results().map_err(failed("notifications"))?)?,
            unread: counts,
        })
    }

    async fn mark_read(
        &self,
        owner: AccountId,
        which: Notifications<'_>,
        read: bool,
        now: Timestamp,
    ) -> StoreResult<bool> {
        let read_at = if read { time(now) } else { JsValue::NULL };
        let owner = text(&owner.to_string());
        match which {
            // Rows already marked keep their time.
            Notifications::Of(of) => self
                .changes(
                    "mark_notifications",
                    "UPDATE notifications SET read_at = ?2 \
                     WHERE owner_id = ?1 AND (read_at IS NULL) = (?2 IS NOT NULL) \
                       AND kind IN (SELECT value FROM json_each(?3))",
                    vec![owner, read_at, kinds(of)],
                )
                .await
                .map(|_| true),
            Notifications::One(id) => self
                .changes(
                    "mark_notification",
                    "UPDATE notifications \
                     SET read_at = CASE WHEN ?3 IS NULL THEN NULL ELSE COALESCE(read_at, ?3) END \
                     WHERE owner_id = ?1 AND id = ?2",
                    vec![owner, number(id), read_at],
                )
                .await
                .map(|changes| changes == 1),
        }
    }

    async fn delete_notification(&self, owner: AccountId, id: NotificationId) -> StoreResult<bool> {
        self.changes(
            "delete_notification",
            "DELETE FROM notifications WHERE owner_id = ?1 AND id = ?2",
            vec![text(&owner.to_string()), number(id)],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn delete_read(&self, owner: AccountId, of: &[NotificationKind]) -> StoreResult<()> {
        self.changes(
            "delete_read_notifications",
            "DELETE FROM notifications WHERE owner_id = ?1 AND read_at IS NOT NULL \
               AND kind IN (SELECT value FROM json_each(?2))",
            vec![text(&owner.to_string()), kinds(of)],
        )
        .await
        .map(drop)
    }

    async fn delete_stale(&self, created_before: Timestamp) -> StoreResult<()> {
        self.changes(
            "delete_stale_notifications",
            "DELETE FROM notifications WHERE created_at < ?1",
            vec![time(created_before)],
        )
        .await
        .map(drop)
    }
}
