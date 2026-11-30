//! Persistence for alerts and the notifications their triggers leave: the `AlertStore` port,
//! its records and an in-memory adapter for tests. Notifications of every kind share one table
//! (`notifications::store`); the D1 adapter lives in `worker_entry`.

use std::sync::{Arc, Mutex};

use async_trait::async_trait;

use super::{AlertCondition, AlertFrequency, AlertMetric, AlertSide, AlertStatus};
use crate::{
    clock::Timestamp,
    market::InstrumentId,
    notifications::store::{
        AlertCause, AlertNotice, MemoryNotificationStore, Notice, NotificationKind,
        NotificationRecord,
    },
    store::{AccountId, AlertId, NotificationId, Revision, StoreError, StoreResult},
};

/// What an alert watches and when it fires, as the person set it.
#[derive(Debug, Clone, PartialEq)]
pub struct AlertDefinition {
    pub instrument: InstrumentId,
    pub metric: AlertMetric,
    pub condition: AlertCondition,
    pub level: f64,
    pub frequency: AlertFrequency,
    pub expires_at: Option<Timestamp>,
    /// Trimmed, single line; absent when the person wrote none.
    pub message: Option<String>,
}

/// A stored alert with its evaluation state.
#[derive(Debug, Clone, PartialEq)]
pub struct AlertRecord {
    pub id: AlertId,
    pub owner: AccountId,
    pub definition: AlertDefinition,
    pub status: AlertStatus,
    /// The side of the level the value was last seen on; absent until it is seen off the level
    /// (greater and less than start without one).
    pub side: Option<AlertSide>,
    pub trigger_count: u32,
    pub last_triggered_at: Option<Timestamp>,
    /// The value that last triggered the alert.
    pub last_value: Option<f64>,
    /// Increases with every change, so a write can require the state it was computed from.
    pub revision: Revision,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl AlertRecord {
    /// The notification the alert leaves when `value` triggers it: a copy of its definition, so
    /// it reads the same after the alert is edited or deleted.
    pub fn notice(&self, value: f64) -> AlertNotice {
        self.notice_of(AlertCause::Triggered(value))
    }

    /// The notification the alert leaves when its market is delisted while it runs.
    pub fn delisted_notice(&self) -> AlertNotice {
        self.notice_of(AlertCause::Delisted)
    }

    fn notice_of(&self, cause: AlertCause) -> AlertNotice {
        let definition = &self.definition;
        AlertNotice {
            alert: Some(self.id),
            instrument: definition.instrument.clone(),
            metric: definition.metric,
            condition: definition.condition,
            level: definition.level,
            cause,
            message: definition.message.clone(),
        }
    }
}

/// A stopped alert to run again from `side`, if it still has the revision it was read at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Restart {
    pub id: AlertId,
    pub revision: Revision,
    pub side: Option<AlertSide>,
}

/// Where an account's alerts and notifications are: it moves on with every change to its alerts
/// and every notification it gets, and never back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AlertVersion(pub i64);

/// What a stream keeps between reads, as it stood at one moment.
#[derive(Debug, Clone, PartialEq)]
pub struct Watched {
    pub version: AlertVersion,
    /// Newest first.
    pub alerts: Vec<AlertRecord>,
    /// New ones of every kind, oldest first.
    pub notifications: Vec<NotificationRecord>,
}

/// Persistence for alerts. D1 in Workers, memory in tests. Every operation is scoped to the
/// owner, so one account never reads or changes another's alerts or notifications.
#[async_trait]
pub trait AlertStore: Send + Sync {
    /// The owner's alerts, newest first.
    async fn alerts(&self, owner: AccountId) -> StoreResult<Vec<AlertRecord>>;
    async fn alert(&self, owner: AccountId, id: AlertId) -> StoreResult<Option<AlertRecord>>;
    /// Stores the alert unless its owner already has `max`; false then.
    async fn insert_alert(&self, alert: &AlertRecord, max: u32) -> StoreResult<bool>;
    /// Writes a stream's evaluation of the alert and moves it to the next revision, only if the
    /// stored alert still has `alert.revision`, the one it was computed from: of two streams
    /// evaluating the same alert, one records the change. With a notification, stores it for the
    /// alert's owner at its `updated_at` in the same transaction, only when the write happened.
    /// False when nothing was written.
    async fn update_alert(
        &self,
        alert: &AlertRecord,
        notification: Option<&AlertNotice>,
    ) -> StoreResult<bool>;
    /// Replaces the alert's definition and arms it again at `side`, updated at `now` and moved
    /// to the next revision, whatever its state: the person's edit wins over a stream's write,
    /// whose revision it moves past. Its trigger history stays as stored. False when the owner
    /// has no such alert.
    async fn edit_alert(
        &self,
        owner: AccountId,
        id: AlertId,
        definition: &AlertDefinition,
        side: Option<AlertSide>,
        now: Timestamp,
    ) -> StoreResult<bool>;
    /// Runs the owner's alerts again, in one transaction: each at its side, updated at `now`
    /// and moved to the next revision, if it still has the revision it names. Others' alerts,
    /// and alerts that changed since they were read, are left as they are.
    async fn restart_alerts(
        &self,
        owner: AccountId,
        restarts: &[Restart],
        now: Timestamp,
    ) -> StoreResult<()>;
    /// Deletes the alert; its notifications stay, without it. False when there was none.
    async fn delete_alert(&self, owner: AccountId, id: AlertId) -> StoreResult<bool>;
    /// Deletes the owner's alerts among `ids` at once; their notifications stay, without them.
    /// Ids of no alert of the owner's are ignored.
    async fn delete_alerts(&self, owner: AccountId, ids: &[AlertId]) -> StoreResult<()>;
    /// What a stream reads each second: whether `watch` would find anything changed.
    async fn version(&self, owner: AccountId) -> StoreResult<AlertVersion>;
    /// What a stream reads when the version moved, in one transaction: the version, the owner's
    /// alerts and up to `limit` of their notifications after `after` (all without it).
    async fn watch(
        &self,
        owner: AccountId,
        after: Option<NotificationId>,
        limit: u32,
    ) -> StoreResult<Watched>;
    /// Tells the owner of every running alert on `instrument` that its market was delisted at
    /// `delisted_at`: one `delisting` notification each at `now`, in one write. An alert that
    /// already has one from `delisted_at` on is skipped, so repeating the call adds none. Returns
    /// how many were stored. Of every owner, as the ingester calls it.
    async fn notify_delisted(
        &self,
        instrument: &InstrumentId,
        delisted_at: Timestamp,
        now: Timestamp,
    ) -> StoreResult<u32>;
}

#[derive(Debug, Default)]
struct MemoryAlerts {
    /// In the order they were created.
    alerts: Vec<AlertRecord>,
    /// Moves on with every change to any alert.
    changes: i64,
    /// How often streams read the version, and everything.
    versions: usize,
    watches: usize,
    unavailable: bool,
}

/// In-process store with the same semantics as the D1 adapter, for tests. Triggers write into
/// the shared notifications table, as the D1 adapter writes into one table.
#[derive(Debug)]
pub struct MemoryAlertStore {
    state: Mutex<MemoryAlerts>,
    notifications: Arc<MemoryNotificationStore>,
}

impl MemoryAlertStore {
    pub fn new(notifications: Arc<MemoryNotificationStore>) -> Self {
        Self {
            state: Mutex::default(),
            notifications,
        }
    }

    /// Makes every subsequent operation fail, to exercise storage outages.
    pub fn set_unavailable(&self, unavailable: bool) {
        self.lock().unavailable = unavailable;
    }

    /// How often streams read the version, and everything, so far.
    pub fn reads(&self) -> (usize, usize) {
        let state = self.lock();
        (state.versions, state.watches)
    }

    /// Both counters only grow, so their sum moves on with either.
    fn version_of(&self, state: &MemoryAlerts) -> AlertVersion {
        AlertVersion(state.changes + self.notifications.inserted())
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, MemoryAlerts> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn available(&self) -> StoreResult<std::sync::MutexGuard<'_, MemoryAlerts>> {
        let state = self.lock();
        if state.unavailable {
            Err(StoreError)
        } else {
            Ok(state)
        }
    }
}

impl MemoryAlerts {
    fn owned(&self, owner: AccountId) -> Vec<AlertRecord> {
        self.alerts
            .iter()
            .rev()
            .filter(|alert| alert.owner == owner)
            .cloned()
            .collect()
    }
}

#[async_trait]
impl AlertStore for MemoryAlertStore {
    async fn alerts(&self, owner: AccountId) -> StoreResult<Vec<AlertRecord>> {
        Ok(self.available()?.owned(owner))
    }

    async fn alert(&self, owner: AccountId, id: AlertId) -> StoreResult<Option<AlertRecord>> {
        Ok(self
            .available()?
            .alerts
            .iter()
            .find(|alert| alert.id == id && alert.owner == owner)
            .cloned())
    }

    async fn insert_alert(&self, alert: &AlertRecord, max: u32) -> StoreResult<bool> {
        let mut state = self.available()?;
        let owned = state
            .alerts
            .iter()
            .filter(|stored| stored.owner == alert.owner)
            .count();
        if owned >= max as usize {
            return Ok(false);
        }
        state.alerts.push(alert.clone());
        state.changes += 1;
        Ok(true)
    }

    async fn update_alert(
        &self,
        alert: &AlertRecord,
        notification: Option<&AlertNotice>,
    ) -> StoreResult<bool> {
        let mut state = self.available()?;
        let Some(stored) = state.alerts.iter_mut().find(|stored| {
            stored.id == alert.id
                && stored.owner == alert.owner
                && stored.revision == alert.revision
        }) else {
            return Ok(false);
        };
        *stored = AlertRecord {
            revision: alert.revision.next(),
            ..alert.clone()
        };
        state.changes += 1;
        // Stored while the alerts are locked, so the write and its notification land together.
        if let Some(notice) = notification {
            self.notifications
                .insert(alert.owner, Notice::Alert(notice.clone()), alert.updated_at);
        }
        Ok(true)
    }

    async fn edit_alert(
        &self,
        owner: AccountId,
        id: AlertId,
        definition: &AlertDefinition,
        side: Option<AlertSide>,
        now: Timestamp,
    ) -> StoreResult<bool> {
        let mut state = self.available()?;
        let Some(stored) = state
            .alerts
            .iter_mut()
            .find(|stored| stored.id == id && stored.owner == owner)
        else {
            return Ok(false);
        };
        stored.definition = definition.clone();
        stored.status = AlertStatus::Active;
        stored.side = side;
        stored.updated_at = now;
        stored.revision = stored.revision.next();
        state.changes += 1;
        Ok(true)
    }

    async fn delete_alert(&self, owner: AccountId, id: AlertId) -> StoreResult<bool> {
        let mut state = self.available()?;
        let before = state.alerts.len();
        state
            .alerts
            .retain(|alert| !(alert.id == id && alert.owner == owner));
        if state.alerts.len() == before {
            return Ok(false);
        }
        state.changes += 1;
        self.notifications.detach_alert(id);
        Ok(true)
    }

    async fn restart_alerts(
        &self,
        owner: AccountId,
        restarts: &[Restart],
        now: Timestamp,
    ) -> StoreResult<()> {
        let mut state = self.available()?;
        for restart in restarts {
            if let Some(stored) = state.alerts.iter_mut().find(|stored| {
                stored.id == restart.id
                    && stored.owner == owner
                    && stored.revision == restart.revision
            }) {
                stored.status = AlertStatus::Active;
                stored.side = restart.side;
                stored.updated_at = now;
                stored.revision = stored.revision.next();
                state.changes += 1;
            }
        }
        Ok(())
    }

    async fn delete_alerts(&self, owner: AccountId, ids: &[AlertId]) -> StoreResult<()> {
        let mut state = self.available()?;
        let mut deleted = Vec::new();
        state.alerts.retain(|alert| {
            let goes = alert.owner == owner && ids.contains(&alert.id);
            if goes {
                deleted.push(alert.id);
            }
            !goes
        });
        state.changes += 1;
        for id in deleted {
            self.notifications.detach_alert(id);
        }
        Ok(())
    }

    async fn version(&self, _owner: AccountId) -> StoreResult<AlertVersion> {
        let mut state = self.available()?;
        state.versions += 1;
        Ok(self.version_of(&state))
    }

    async fn watch(
        &self,
        owner: AccountId,
        after: Option<NotificationId>,
        limit: u32,
    ) -> StoreResult<Watched> {
        let mut state = self.available()?;
        state.watches += 1;
        Ok(Watched {
            version: self.version_of(&state),
            alerts: state.owned(owner),
            notifications: self.notifications.after(owner, after, limit),
        })
    }

    async fn notify_delisted(
        &self,
        instrument: &InstrumentId,
        delisted_at: Timestamp,
        now: Timestamp,
    ) -> StoreResult<u32> {
        let state = self.available()?;
        let mut stored = 0;
        for alert in state.alerts.iter().filter(|alert| {
            alert.status == AlertStatus::Active && &alert.definition.instrument == instrument
        }) {
            let told = self.notifications.any(|record| match &record.notice {
                Notice::Alert(notice) => {
                    notice.alert == Some(alert.id)
                        && record.notice.kind() == NotificationKind::Delisting
                        && record.created_at >= delisted_at
                }
                Notice::Mention(_) => false,
            });
            if !told {
                self.notifications
                    .insert(alert.owner, Notice::Alert(alert.delisted_notice()), now);
                stored += 1;
            }
        }
        Ok(stored)
    }
}
