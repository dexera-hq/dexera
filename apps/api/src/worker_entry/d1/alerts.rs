//! Alerts and their versions in D1.

use std::cmp::Reverse;

use async_trait::async_trait;
use serde::Deserialize;
use worker::wasm_bindgen::JsValue;

use super::{
    D1Store, failed,
    notifications::{known_kinds, notification_records},
    number, optional_number, optional_text, optional_time, stored, text, time,
};
use crate::{
    alerts::{
        AlertCondition, AlertFrequency, AlertMetric, AlertSide, AlertStatus,
        store::{
            AlertDefinition, AlertRecord, AlertStore, ArmedGroup, LevelBounds, Restart, Watched,
        },
    },
    clock::Timestamp,
    market::InstrumentId,
    notifications::store::{AlertNotice, NotificationKind},
    sql,
    store::{AccountId, AlertId, AlertVersion, NotificationId, Revision, StoreError, StoreResult},
};

/// An alert row; enums are their wire names.
#[derive(Deserialize)]
struct AlertRow {
    id: String,
    owner_id: String,
    instrument: String,
    metric: String,
    condition: String,
    level: f64,
    frequency: String,
    expires_at: Option<i64>,
    message: Option<String>,
    status: String,
    side: Option<String>,
    trigger_count: u32,
    last_triggered_at: Option<i64>,
    last_value: Option<f64>,
    revision: i64,
    created_at: i64,
    updated_at: i64,
    armed_at: Option<i64>,
}

/// A group of armed alerts by market, metric and side.
#[derive(Deserialize)]
struct GroupRow {
    instrument: String,
    metric: String,
    side: Option<String>,
    lowest: f64,
    highest: f64,
    count: u32,
}

impl GroupRow {
    fn into_group(self) -> StoreResult<ArmedGroup> {
        Ok(ArmedGroup {
            instrument: stored(&self.instrument, InstrumentId::parse)?,
            metric: stored(&self.metric, AlertMetric::parse)?,
            side: self
                .side
                .map(|side| stored(&side, AlertSide::parse))
                .transpose()?,
            lowest: self.lowest,
            highest: self.highest,
            count: self.count,
        })
    }
}

impl AlertRow {
    fn into_record(self) -> StoreResult<AlertRecord> {
        Ok(AlertRecord {
            id: AlertId::from_stored(&self.id)?,
            owner: AccountId::from_stored(&self.owner_id)?,
            definition: AlertDefinition {
                instrument: stored(&self.instrument, InstrumentId::parse)?,
                metric: stored(&self.metric, AlertMetric::parse)?,
                condition: stored(&self.condition, AlertCondition::parse)?,
                level: self.level,
                frequency: stored(&self.frequency, AlertFrequency::parse)?,
                expires_at: self.expires_at.map(Timestamp::from_unix_ms),
                message: self.message,
            },
            status: stored(&self.status, AlertStatus::parse)?,
            side: self
                .side
                .map(|side| stored(&side, AlertSide::parse))
                .transpose()?,
            trigger_count: self.trigger_count,
            last_triggered_at: self.last_triggered_at.map(Timestamp::from_unix_ms),
            last_value: self.last_value,
            revision: Revision::from_stored(self.revision)?,
            created_at: Timestamp::from_unix_ms(self.created_at),
            updated_at: Timestamp::from_unix_ms(self.updated_at),
            armed_at: self.armed_at.map(Timestamp::from_unix_ms),
        })
    }
}

/// Moves account `?1`'s alert version on, in the transaction of a change to its alerts, so its
/// tabs read them again. A notification does so by itself (migration 0006).
const MOVE_ALERT_VERSION: &str =
    "UPDATE accounts SET alert_version = alert_version + 1 WHERE id = ?1";

/// The same, only when alert `?2` now carries the write `?3`.
const MOVE_ALERT_VERSION_IF_CLAIMED: &str = "UPDATE accounts SET alert_version = alert_version + 1 \
     WHERE id = ?1 AND EXISTS (SELECT 1 FROM alerts WHERE id = ?2 AND claim = ?3)";

#[derive(Deserialize)]
struct AlertVersionRow {
    alert_version: i64,
}

impl AlertVersionRow {
    fn into_version(self) -> StoreResult<AlertVersion> {
        AlertVersion::from_stored(self.alert_version)
    }
}

/// The owner's alerts, newest first.
fn alert_records(rows: Vec<AlertRow>) -> StoreResult<Vec<AlertRecord>> {
    let mut records = rows
        .into_iter()
        .map(AlertRow::into_record)
        .collect::<StoreResult<Vec<_>>>()?;
    records.sort_by_cached_key(|alert| (Reverse(alert.created_at), alert.id.to_string()));
    Ok(records)
}

impl D1Store {
    /// Runs a statement that changes `owner`'s alerts and moves their version on, as one
    /// transaction, and returns the number of rows the statement changed.
    async fn change_alerts(
        &self,
        owner: AccountId,
        operation: &'static str,
        sql: &'static str,
        values: Vec<JsValue>,
    ) -> StoreResult<usize> {
        let results = self
            .batch(
                operation,
                vec![
                    (sql, values),
                    (MOVE_ALERT_VERSION, vec![text(&owner.to_string())]),
                ],
            )
            .await?;
        Self::changed(&results, 0, operation)
    }
}

#[async_trait]
impl AlertStore for D1Store {
    async fn alerts(&self, owner: AccountId) -> StoreResult<Vec<AlertRecord>> {
        alert_records(
            self.all("alerts", sql::OWNER_ALERTS, vec![text(&owner.to_string())])
                .await?,
        )
    }

    async fn alert(&self, owner: AccountId, id: AlertId) -> StoreResult<Option<AlertRecord>> {
        self.first::<AlertRow>(
            "alert",
            concat!(
                "SELECT ",
                sql::alert_columns!(),
                " FROM alerts WHERE id = ?1 AND owner_id = ?2"
            ),
            vec![text(&id.to_string()), text(&owner.to_string())],
        )
        .await?
        .map(AlertRow::into_record)
        .transpose()
    }

    async fn insert_alert(&self, alert: &AlertRecord, max: u32) -> StoreResult<bool> {
        let definition = &alert.definition;
        // One statement, so the count and the insert are atomic in D1.
        self.change_alerts(
            alert.owner,
            "insert_alert",
            concat!(
                "INSERT INTO alerts (",
                sql::alert_columns!(),
                ") SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, \
                   ?18 WHERE (SELECT COUNT(*) FROM alerts WHERE owner_id = ?2) < ?19"
            ),
            vec![
                text(&alert.id.to_string()),
                text(&alert.owner.to_string()),
                text(definition.instrument.as_str()),
                text(definition.metric.as_str()),
                text(definition.condition.as_str()),
                JsValue::from_f64(definition.level),
                text(definition.frequency.as_str()),
                optional_time(definition.expires_at),
                optional_text(definition.message.as_deref()),
                text(alert.status.as_str()),
                optional_text(alert.side.map(AlertSide::as_str)),
                JsValue::from(alert.trigger_count),
                optional_time(alert.last_triggered_at),
                optional_number(alert.last_value),
                number(alert.revision),
                time(alert.created_at),
                time(alert.updated_at),
                optional_time(alert.armed_at),
                JsValue::from(max),
            ],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn armed_groups(&self, limit: u32) -> StoreResult<Vec<ArmedGroup>> {
        let rows: Vec<GroupRow> = self
            .all(
                "armed_groups",
                sql::ARMED_GROUPS,
                vec![text(AlertStatus::Active.as_str()), number(limit)],
            )
            .await?;
        // A group this build cannot read is left out rather than stopping every account's alerts.
        let read = rows.len();
        let groups: Vec<ArmedGroup> = rows
            .into_iter()
            .filter_map(|row| row.into_group().ok())
            .collect();
        if groups.len() < read {
            tracing::error!(skipped = read - groups.len(), "armed_groups_unreadable");
        }
        Ok(groups)
    }

    async fn due(
        &self,
        bounds: &[LevelBounds],
        valued: &[(InstrumentId, AlertMetric)],
        now: Timestamp,
        limit: u32,
    ) -> StoreResult<Vec<AlertRecord>> {
        let valued = serde_json::Value::Array(
            valued
                .iter()
                .map(|(instrument, metric)| {
                    serde_json::json!([instrument.as_str(), metric.as_str()])
                })
                .collect(),
        );
        let bounds = serde_json::Value::Array(
            bounds
                .iter()
                .map(|bounds| {
                    serde_json::json!([
                        bounds.instrument.as_str(),
                        bounds.metric.as_str(),
                        bounds.low,
                        bounds.high
                    ])
                })
                .collect(),
        );
        let rows: Vec<AlertRow> = self
            .all(
                "due_alerts",
                sql::DUE_ALERTS,
                vec![
                    text(AlertStatus::Active.as_str()),
                    text(&bounds.to_string()),
                    time(now),
                    number(limit),
                    text(&valued.to_string()),
                ],
            )
            .await?;
        // One unreadable row must not stop every account's alerts: it is skipped and logged.
        let read = rows.len();
        let records: Vec<AlertRecord> = rows
            .into_iter()
            .filter_map(|row| row.into_record().ok())
            .collect();
        if records.len() < read {
            tracing::error!(skipped = read - records.len(), "due_alerts_unreadable");
        }
        Ok(records)
    }

    async fn update_alert(
        &self,
        alert: &AlertRecord,
        notification: Option<&AlertNotice>,
    ) -> StoreResult<bool> {
        // The write names itself, and the notification is stored only if this write is the one
        // the alert now carries, in the same transaction. The definition is the one the
        // revision was read with, so only the evaluation state is written.
        let claim = uuid::Uuid::new_v4().to_string();
        let mut statements = vec![(
            "UPDATE alerts SET status = ?3, side = ?4, trigger_count = ?5, \
               last_triggered_at = ?6, last_value = ?7, updated_at = ?8, claim = ?9, \
               revision = revision + 1 \
             WHERE id = ?1 AND owner_id = ?2 AND revision = ?10",
            vec![
                text(&alert.id.to_string()),
                text(&alert.owner.to_string()),
                text(alert.status.as_str()),
                optional_text(alert.side.map(AlertSide::as_str)),
                JsValue::from(alert.trigger_count),
                optional_time(alert.last_triggered_at),
                optional_number(alert.last_value),
                time(alert.updated_at),
                text(&claim),
                number(alert.revision),
            ],
        )];
        if notification.is_none() {
            statements.push((
                MOVE_ALERT_VERSION_IF_CLAIMED,
                vec![
                    text(&alert.owner.to_string()),
                    text(&alert.id.to_string()),
                    text(&claim),
                ],
            ));
        }
        if let Some(notice) = notification {
            statements.push((
                "INSERT INTO notifications (owner_id, kind, alert_id, instrument, metric, \
                   condition, level, value, message, created_at) \
                 SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 \
                 WHERE EXISTS (SELECT 1 FROM alerts WHERE id = ?11 AND claim = ?12)",
                vec![
                    text(&alert.owner.to_string()),
                    text(notice.cause.kind().as_str()),
                    optional_text(notice.alert.map(|id| id.to_string()).as_deref()),
                    text(notice.instrument.as_str()),
                    text(notice.metric.as_str()),
                    text(notice.condition.as_str()),
                    JsValue::from_f64(notice.level),
                    optional_number(notice.cause.value()),
                    optional_text(notice.message.as_deref()),
                    time(alert.updated_at),
                    text(&alert.id.to_string()),
                    text(&claim),
                ],
            ));
        }
        let results = self.batch("update_alert", statements).await?;
        Ok(Self::changed(&results, 0, "update_alert")? == 1)
    }

    async fn edit_alert(
        &self,
        owner: AccountId,
        id: AlertId,
        definition: &AlertDefinition,
        side: Option<AlertSide>,
        now: Timestamp,
    ) -> StoreResult<bool> {
        self.change_alerts(
            owner,
            "edit_alert",
            "UPDATE alerts SET instrument = ?3, metric = ?4, condition = ?5, level = ?6, \
               frequency = ?7, expires_at = ?8, message = ?9, status = ?10, side = ?11, \
               updated_at = ?12, armed_at = ?12, revision = revision + 1 \
             WHERE id = ?1 AND owner_id = ?2",
            vec![
                text(&id.to_string()),
                text(&owner.to_string()),
                text(definition.instrument.as_str()),
                text(definition.metric.as_str()),
                text(definition.condition.as_str()),
                JsValue::from_f64(definition.level),
                text(definition.frequency.as_str()),
                optional_time(definition.expires_at),
                optional_text(definition.message.as_deref()),
                text(AlertStatus::Active.as_str()),
                optional_text(side.map(AlertSide::as_str)),
                time(now),
            ],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn delete_alert(&self, owner: AccountId, id: AlertId) -> StoreResult<bool> {
        // The schema's ON DELETE SET NULL keeps the alert's notifications without it. D1 counts
        // the rows it changes that way too, so any change means the alert went.
        self.change_alerts(
            owner,
            "delete_alert",
            "DELETE FROM alerts WHERE id = ?1 AND owner_id = ?2",
            vec![text(&id.to_string()), text(&owner.to_string())],
        )
        .await
        .map(|changes| changes > 0)
    }

    async fn restart_alerts(
        &self,
        owner: AccountId,
        restarts: &[Restart],
        now: Timestamp,
    ) -> StoreResult<()> {
        let restarts: serde_json::Value = restarts
            .iter()
            .map(|restart| {
                serde_json::json!({
                    "id": restart.id.to_string(),
                    "revision": restart.revision,
                    "side": restart.side.map(AlertSide::as_str),
                })
            })
            .collect();
        // One statement, so every restart lands or none does. Each requires the revision its
        // side was computed from, so an alert edited meanwhile keeps the edit.
        self.change_alerts(
            owner,
            "restart_alerts",
            "UPDATE alerts SET status = ?3, side = json_extract(restart.value, '$.side'), \
               updated_at = ?4, armed_at = ?4, revision = alerts.revision + 1 \
             FROM json_each(?2) AS restart \
             WHERE alerts.owner_id = ?1 \
               AND alerts.id = json_extract(restart.value, '$.id') \
               AND alerts.revision = json_extract(restart.value, '$.revision')",
            vec![
                text(&owner.to_string()),
                text(&restarts.to_string()),
                text(AlertStatus::Active.as_str()),
                time(now),
            ],
        )
        .await
        .map(drop)
    }

    async fn delete_alerts(&self, owner: AccountId, ids: &[AlertId]) -> StoreResult<()> {
        let ids: serde_json::Value = ids.iter().map(ToString::to_string).collect();
        // One statement. The schema's ON DELETE SET NULL keeps their notifications without
        // them; nothing here reads the change count, which D1 inflates with those rows.
        self.change_alerts(
            owner,
            "delete_alerts",
            "DELETE FROM alerts WHERE owner_id = ?1 AND id IN (SELECT value FROM json_each(?2))",
            vec![text(&owner.to_string()), text(&ids.to_string())],
        )
        .await
        .map(drop)
    }

    async fn version(&self, owner: AccountId) -> StoreResult<AlertVersion> {
        // One row; each open tab reads it every few seconds. No account has no alerts.
        self.first::<AlertVersionRow>(
            "alert_version",
            sql::ALERT_VERSION,
            vec![text(&owner.to_string())],
        )
        .await?
        .map_or(Ok(AlertVersion::FIRST), AlertVersionRow::into_version)
    }

    async fn watch(
        &self,
        owner: AccountId,
        after: Option<NotificationId>,
        limit: u32,
    ) -> StoreResult<Watched> {
        let owner = text(&owner.to_string());
        // One transaction, so the version is the one the rest was read at.
        let results = self
            .batch(
                "watch_alerts",
                vec![
                    (sql::ALERT_VERSION, vec![owner.clone()]),
                    (sql::OWNER_ALERTS, vec![owner.clone()]),
                    (
                        sql::NEW_NOTIFICATIONS,
                        vec![
                            owner,
                            // Ids start at 1, and a bound is what lets the index start there.
                            after.map_or(JsValue::from(0), number),
                            JsValue::from(limit),
                            known_kinds(),
                        ],
                    ),
                ],
            )
            .await?;
        let [version, alerts, notifications] = results.as_slice() else {
            return Err(StoreError);
        };
        Ok(Watched {
            version: version
                .results::<AlertVersionRow>()
                .map_err(failed("watch_alerts"))?
                .pop()
                .map_or(Ok(AlertVersion::FIRST), AlertVersionRow::into_version)?,
            alerts: alert_records(alerts.results().map_err(failed("watch_alerts"))?)?,
            notifications: notification_records(
                notifications.results().map_err(failed("watch_alerts"))?,
            )?,
        })
    }

    async fn notify_delisted(
        &self,
        instrument: &InstrumentId,
        delisted_at: Timestamp,
        now: Timestamp,
    ) -> StoreResult<u32> {
        let changes = self
            .changes(
                "notify_delisted",
                "INSERT INTO notifications (owner_id, kind, alert_id, instrument, metric, \
                   condition, level, message, created_at) \
                 SELECT a.owner_id, ?3, a.id, a.instrument, a.metric, a.condition, a.level, \
                   a.message, ?4 \
                 FROM alerts AS a \
                 WHERE a.instrument = ?1 AND a.status = ?5 \
                   AND NOT EXISTS (SELECT 1 FROM notifications AS n \
                     WHERE n.alert_id = a.id AND n.kind = ?3 AND n.created_at >= ?2)",
                vec![
                    text(instrument.as_str()),
                    time(delisted_at),
                    text(NotificationKind::Delisting.as_str()),
                    time(now),
                    text(AlertStatus::Active.as_str()),
                ],
            )
            .await?;
        Ok(u32::try_from(changes).unwrap_or(u32::MAX))
    }
}
