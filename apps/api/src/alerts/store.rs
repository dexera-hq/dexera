//! Persistence for alerts and the notifications their triggers leave: the `AlertStore` port,
//! its records and an in-memory adapter for tests. Notifications of every kind share one table
//! (`notifications::store`); the D1 adapter lives in `worker_entry`.

use std::sync::{Arc, Mutex};

use async_trait::async_trait;

use super::{
    AlertCondition, AlertFrequency, AlertMetric, AlertSide, AlertStatus,
    rules::{MarketMetric, ValueRange},
};
use crate::{
    clock::Timestamp,
    market::InstrumentId,
    notifications::store::{
        AlertCause, AlertNotice, MemoryNotificationStore, Notice, NotificationKind,
        NotificationRecord,
    },
    store::{AccountId, AlertId, AlertVersion, NotificationId, Revision, StoreError, StoreResult},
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

impl AlertDefinition {
    /// What it watches.
    pub fn market_metric(&self) -> MarketMetric {
        MarketMetric {
            instrument: self.instrument.clone(),
            metric: self.metric,
        }
    }

    /// Whether its expiration has passed at `now`: it must be edited to run again.
    pub fn lapsed(&self, now: Timestamp) -> bool {
        self.expires_at.is_some_and(|at| at <= now)
    }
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
    /// When the person last created, edited or restarted it; none for alerts armed before it
    /// was recorded, which count as armed long ago. The job's own writes leave it.
    pub armed_at: Option<Timestamp>,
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

/// What a tab's check reads when anything changed, as it stood at one moment.
#[derive(Debug, Clone, PartialEq)]
pub struct Watched {
    pub version: AlertVersion,
    /// Newest first.
    pub alerts: Vec<AlertRecord>,
    /// New ones of every kind, oldest first.
    pub notifications: Vec<NotificationRecord>,
}

/// The armed alerts on one market, metric and side.
#[derive(Debug, Clone, PartialEq)]
pub struct ArmedGroup {
    pub market: MarketMetric,
    pub side: Option<AlertSide>,
    /// From the lowest level among them to the highest.
    pub levels: ValueRange,
    pub count: u32,
}

impl ArmedGroup {
    /// Whether values over `range` may have moved one of these alerts across its level: the
    /// nearest level on the side they could cross to is within it. Alerts with no side yet move
    /// on any value, so they are read apart (`AlertStore::due`) and this is false for them.
    pub fn reached_by(&self, range: ValueRange) -> bool {
        match self.side {
            Some(side @ AlertSide::Below) => range.reaches(side, self.levels.low),
            Some(side @ AlertSide::Above) => range.reaches(side, self.levels.high),
            None => false,
        }
    }
}

/// The values a market's metric took over a run: an alert seen below a level up to `range.high`,
/// or above one down to `range.low`, may have crossed it.
#[derive(Debug, Clone, PartialEq)]
pub struct LevelBounds {
    pub market: MarketMetric,
    pub range: ValueRange,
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
    /// The armed alerts of every owner by market, metric and side, at most `limit` groups: what
    /// the per-minute job reads tickers and ranges for. Only the job calls it.
    async fn armed_groups(&self, limit: u32) -> StoreResult<Vec<ArmedGroup>>;
    /// The armed alerts of every owner whose state may change at `now`, at most `limit`: those
    /// past their expiry, those whose level lies within their market and metric's `bounds` on the
    /// side they could cross to, and those with no side yet on a market and metric in `valued`,
    /// the ones with a value. Every alert the job's rules would change is among them; the job
    /// evaluates each. The least recently changed come first, except that an alert with no side
    /// and no expiry comes after every other: one whose value sits on its level stays unchanged,
    /// so it never crowds out alerts that can fire. Only the job calls it.
    async fn due(
        &self,
        bounds: &[LevelBounds],
        valued: &[MarketMetric],
        now: Timestamp,
        limit: u32,
    ) -> StoreResult<Vec<AlertRecord>>;
    /// Writes the job's evaluation of the alert and moves it to the next revision, only if the
    /// stored alert still has `alert.revision`, the one it was computed from: of two runs
    /// evaluating the same alert, one records the change. With a notification, stores it for the
    /// alert's owner at its `updated_at` in the same transaction, only when the write happened.
    /// False when nothing was written.
    async fn update_alert(
        &self,
        alert: &AlertRecord,
        notification: Option<&AlertNotice>,
    ) -> StoreResult<bool>;
    /// Replaces the alert's definition and arms it again at `side`, updated and armed at `now`
    /// and moved to the next revision, whatever its state: the person's edit wins over the job's write,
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
    /// Runs the owner's alerts again, in one transaction: each at its side, updated and armed at
    /// `now` and moved to the next revision, if it still has the revision it names. Others' alerts,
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
    /// What a tab's check reads: whether `watch` would find anything changed.
    async fn version(&self, owner: AccountId) -> StoreResult<AlertVersion>;
    /// What a tab's check reads when the version moved, in one transaction: the version, the owner's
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

/// How often tabs' checks read what.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct AlertReads {
    pub versions: usize,
    /// Everything: the alerts and the new notifications.
    pub watches: usize,
}

#[derive(Debug, Default)]
struct MemoryAlerts {
    /// In the order they were created.
    alerts: Vec<AlertRecord>,
    /// Moves on with every change to any alert.
    changes: i64,
    reads: AlertReads,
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

    /// What tabs' checks read so far.
    pub fn reads(&self) -> AlertReads {
        self.lock().reads
    }

    /// Both counters only grow, so their sum moves on with either.
    fn version_of(&self, state: &MemoryAlerts) -> StoreResult<AlertVersion> {
        AlertVersion::from_stored(state.changes + self.notifications.inserted())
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

    async fn armed_groups(&self, limit: u32) -> StoreResult<Vec<ArmedGroup>> {
        let mut groups: Vec<ArmedGroup> = Vec::new();
        for alert in self
            .available()?
            .alerts
            .iter()
            .filter(|alert| alert.status == AlertStatus::Active)
        {
            let market = alert.definition.market_metric();
            let level = ValueRange::point(alert.definition.level);
            match groups
                .iter_mut()
                .find(|group| group.market == market && group.side == alert.side)
            {
                Some(group) => {
                    group.levels = group.levels.union(level);
                    group.count += 1;
                }
                None => groups.push(ArmedGroup {
                    market,
                    side: alert.side,
                    levels: level,
                    count: 1,
                }),
            }
        }
        groups.truncate(limit as usize);
        Ok(groups)
    }

    async fn due(
        &self,
        bounds: &[LevelBounds],
        valued: &[MarketMetric],
        now: Timestamp,
        limit: u32,
    ) -> StoreResult<Vec<AlertRecord>> {
        let mut due: Vec<AlertRecord> = self
            .available()?
            .alerts
            .iter()
            .filter(|alert| {
                let definition = &alert.definition;
                let market = definition.market_metric();
                alert.status == AlertStatus::Active
                    && (definition.lapsed(now)
                        || match alert.side {
                            None => valued.contains(&market),
                            Some(side) => bounds.iter().any(|bounds| {
                                bounds.market == market
                                    && bounds.range.reaches(side, definition.level)
                            }),
                        })
            })
            .cloned()
            .collect();
        due.sort_by_key(|alert| {
            (
                alert.side.is_none() && !alert.definition.lapsed(now),
                alert.updated_at,
            )
        });
        due.truncate(limit as usize);
        Ok(due)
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
        // Only the evaluation state, as the D1 adapter writes it.
        *stored = AlertRecord {
            revision: alert.revision.next(),
            definition: stored.definition.clone(),
            armed_at: stored.armed_at,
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
        stored.armed_at = Some(now);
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
                stored.armed_at = Some(now);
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
        state.reads.versions += 1;
        self.version_of(&state)
    }

    async fn watch(
        &self,
        owner: AccountId,
        after: Option<NotificationId>,
        limit: u32,
    ) -> StoreResult<Watched> {
        let mut state = self.available()?;
        state.reads.watches += 1;
        Ok(Watched {
            version: self.version_of(&state)?,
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
