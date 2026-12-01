//! Persistence for notifications: the `NotificationStore` port, its records and an in-memory
//! table for tests. Alerts and chat write their kinds through their own stores, in the
//! transaction of the change that causes them; the D1 adapter lives in `worker_entry`.

use std::sync::{Mutex, MutexGuard};

use async_trait::async_trait;

use crate::{
    alerts::{AlertCondition, AlertMetric},
    chat::{AuthorName, RoomName},
    clock::Timestamp,
    market::InstrumentId,
    schema::wire_enum,
    store::{
        AccountId, AlertId, AvatarId, MessageId, NotificationId, RoomId, StoreError, StoreResult,
    },
};

wire_enum!(
    /// Which kind of notification a record is, as payloads tag it and storage keeps it.
    NotificationKind {
        /// An alert triggered.
        Alert = "alert",
        /// Someone mentioned the person in a chat room.
        Mention = "mention",
        /// A running alert's market was delisted; it cannot trigger until it is listed again.
        Delisting = "delisting",
    }
);

/// Why an alert left a notification.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum AlertCause {
    /// Triggered by this value.
    Triggered(f64),
    /// Its market was delisted while it was running.
    Delisted,
}

impl AlertCause {
    /// The kind of notification it leaves.
    pub const fn kind(self) -> NotificationKind {
        match self {
            Self::Triggered(_) => NotificationKind::Alert,
            Self::Delisted => NotificationKind::Delisting,
        }
    }

    pub const fn value(self) -> Option<f64> {
        match self {
            Self::Triggered(value) => Some(value),
            Self::Delisted => None,
        }
    }
}

/// What an alert's trigger, or its market's delisting, records: a copy of the alert's
/// definition, so it reads the same after the alert is edited or deleted, and the cause.
#[derive(Debug, Clone, PartialEq)]
pub struct AlertNotice {
    /// Absent once the alert is deleted.
    pub alert: Option<AlertId>,
    pub instrument: InstrumentId,
    pub metric: AlertMetric,
    pub condition: AlertCondition,
    pub level: f64,
    pub cause: AlertCause,
    pub message: Option<String>,
}

/// What a mention records: the room and message, and copies of the room's name, the author's
/// name and picture and the start of the text, as they were when it was posted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MentionNotice {
    pub room: RoomId,
    pub room_name: RoomName,
    pub message: MessageId,
    pub author_name: AuthorName,
    pub author_avatar: Option<AvatarId>,
    pub excerpt: String,
}

/// What a notification is about: an alert's (`alert` and `delisting` kinds, by its cause) or a
/// mention.
#[derive(Debug, Clone, PartialEq)]
pub enum Notice {
    Alert(AlertNotice),
    Mention(MentionNotice),
}

impl Notice {
    pub const fn kind(&self) -> NotificationKind {
        match self {
            Self::Alert(notice) => notice.cause.kind(),
            Self::Mention(_) => NotificationKind::Mention,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct NotificationRecord {
    /// Increases with every notification of any kind, so streams send those after the last one
    /// seen.
    pub id: NotificationId,
    pub notice: Notice,
    pub created_at: Timestamp,
    pub read: bool,
}

/// Unread notifications of each kind.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct UnreadCounts {
    pub alert: u32,
    pub mention: u32,
    pub delisting: u32,
}

impl UnreadCounts {
    /// The count of `kind`, to set or add to.
    pub fn of(&mut self, kind: NotificationKind) -> &mut u32 {
        match kind {
            NotificationKind::Alert => &mut self.alert,
            NotificationKind::Mention => &mut self.mention,
            NotificationKind::Delisting => &mut self.delisting,
        }
    }
}

/// The newest notifications and how many of all the owner's are unread.
#[derive(Debug, Clone, PartialEq)]
pub struct NotificationPage {
    /// Newest first.
    pub notifications: Vec<NotificationRecord>,
    pub unread: UnreadCounts,
}

/// Which notifications a read mark applies to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Notifications<'a> {
    /// Every one of these kinds: the ones the person sees.
    Of(&'a [NotificationKind]),
    One(NotificationId),
}

impl Notifications<'_> {
    fn names(self, record: &NotificationRecord) -> bool {
        match self {
            Self::Of(kinds) => kinds.contains(&record.notice.kind()),
            Self::One(id) => record.id == id,
        }
    }
}

/// Reading and tidying notifications, whatever their kind. D1 in Workers, memory in tests. Every
/// operation is scoped to the owner, so one account never reads or changes another's.
#[async_trait]
pub trait NotificationStore: Send + Sync {
    /// The `limit` newest notifications, and the unread counts over all of them.
    async fn notifications(&self, owner: AccountId, limit: u32) -> StoreResult<NotificationPage>;
    /// Marks notifications read or unread. False when `One` names none of the owner's.
    async fn mark_read(
        &self,
        owner: AccountId,
        which: Notifications<'_>,
        read: bool,
        now: Timestamp,
    ) -> StoreResult<bool>;
    /// Deletes one notification. False when it names none of the owner's.
    async fn delete_notification(&self, owner: AccountId, id: NotificationId) -> StoreResult<bool>;
    /// Deletes the owner's read notifications of these kinds.
    async fn delete_read(&self, owner: AccountId, kinds: &[NotificationKind]) -> StoreResult<()>;
    /// Deletes notifications created before the time, for the daily cron.
    async fn delete_stale(&self, created_before: Timestamp) -> StoreResult<()>;
}

#[derive(Debug, Clone)]
struct Stored {
    owner: AccountId,
    record: NotificationRecord,
}

#[derive(Debug, Default)]
struct MemoryNotifications {
    /// In the order they were created.
    notifications: Vec<Stored>,
    last_id: Option<NotificationId>,
    /// Messages whose mentions are kept from someone who blocked their author.
    hidden: Vec<(AccountId, MessageId)>,
    unavailable: bool,
}

/// In-process table with the same semantics as the D1 adapter, for tests. The memory alert and
/// chat stores share it and write their kinds into it, as their D1 adapters write into one
/// table.
#[derive(Debug, Default)]
pub struct MemoryNotificationStore(Mutex<MemoryNotifications>);

impl MemoryNotificationStore {
    /// Makes every subsequent `NotificationStore` operation fail, to exercise storage outages.
    /// The alert and chat stores keep writing.
    pub fn set_unavailable(&self, unavailable: bool) {
        self.lock().unavailable = unavailable;
    }

    /// Every notification stored, for any owner.
    pub fn count(&self) -> usize {
        self.lock().notifications.len()
    }

    /// How many were ever stored.
    pub(crate) fn inserted(&self) -> i64 {
        self.lock().last_id.map_or(0, i64::from)
    }

    /// Whether any stored notification, of any owner, matches.
    pub(crate) fn any(&self, matches: impl Fn(&NotificationRecord) -> bool) -> bool {
        self.lock()
            .notifications
            .iter()
            .any(|stored| matches(&stored.record))
    }

    /// Stores a notification under the next id and returns it.
    pub(crate) fn insert(
        &self,
        owner: AccountId,
        notice: Notice,
        created_at: Timestamp,
    ) -> NotificationId {
        let mut state = self.lock();
        let id = state
            .last_id
            .map_or(NotificationId::FIRST, NotificationId::next);
        state.last_id = Some(id);
        state.notifications.push(Stored {
            owner,
            record: NotificationRecord {
                id,
                notice,
                created_at,
                read: false,
            },
        });
        id
    }

    /// Up to `limit` of the owner's notifications after `after` (all without it), oldest first.
    pub(crate) fn after(
        &self,
        owner: AccountId,
        after: Option<NotificationId>,
        limit: u32,
    ) -> Vec<NotificationRecord> {
        self.lock()
            .notifications
            .iter()
            .filter(|stored| stored.owner == owner && Some(stored.record.id) > after)
            .take(usize::try_from(limit).unwrap_or(usize::MAX))
            .map(|stored| stored.record.clone())
            .collect()
    }

    /// Unlinks a deleted alert from its notifications, which stay.
    pub(crate) fn detach_alert(&self, alert: AlertId) {
        for stored in &mut self.lock().notifications {
            if let Notice::Alert(notice) = &mut stored.record.notice
                && notice.alert == Some(alert)
            {
                notice.alert = None;
            }
        }
    }

    /// Keeps the mentions these messages made from the owner, or shows them again.
    pub(crate) fn hide(&self, owner: AccountId, messages: &[MessageId], hide: bool) {
        let mut state = self.lock();
        state
            .hidden
            .retain(|(of, message)| *of != owner || !messages.contains(message));
        if hide {
            state.hidden.extend(messages.iter().map(|id| (owner, *id)));
        }
    }

    /// Deletes what the room told the owner.
    pub(crate) fn delete_room_of(&self, owner: AccountId, room: RoomId) {
        self.lock().notifications.retain(|stored| {
            stored.owner != owner
                || !matches!(&stored.record.notice, Notice::Mention(notice) if notice.room == room)
        });
    }

    /// Deletes the mentions one message of the room made or, with none, every message of it.
    pub(crate) fn delete_mentions(&self, room: RoomId, message: Option<MessageId>) {
        self.lock()
            .notifications
            .retain(|stored| match &stored.record.notice {
                Notice::Mention(notice) => {
                    notice.room != room || message.is_some_and(|id| notice.message != id)
                }
                Notice::Alert(_) => true,
            });
    }

    fn lock(&self) -> MutexGuard<'_, MemoryNotifications> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn available(&self) -> StoreResult<MutexGuard<'_, MemoryNotifications>> {
        let state = self.lock();
        if state.unavailable {
            Err(StoreError)
        } else {
            Ok(state)
        }
    }
}

#[async_trait]
impl NotificationStore for MemoryNotificationStore {
    async fn notifications(&self, owner: AccountId, limit: u32) -> StoreResult<NotificationPage> {
        let state = self.available()?;
        let owned = || {
            state
                .notifications
                .iter()
                .filter(move |stored| stored.owner == owner)
                .filter(|stored| match &stored.record.notice {
                    Notice::Mention(mention) => !state.hidden.contains(&(owner, mention.message)),
                    Notice::Alert(_) => true,
                })
        };
        let mut unread = UnreadCounts::default();
        for stored in owned().filter(|stored| !stored.record.read) {
            let count = unread.of(stored.record.notice.kind());
            *count = count.saturating_add(1);
        }
        Ok(NotificationPage {
            notifications: owned()
                .rev()
                .take(usize::try_from(limit).unwrap_or(usize::MAX))
                .map(|stored| stored.record.clone())
                .collect(),
            unread,
        })
    }

    async fn mark_read(
        &self,
        owner: AccountId,
        which: Notifications<'_>,
        read: bool,
        _now: Timestamp,
    ) -> StoreResult<bool> {
        let mut state = self.available()?;
        let mut found = false;
        for stored in &mut state.notifications {
            if stored.owner == owner && which.names(&stored.record) {
                stored.record.read = read;
                found = true;
            }
        }
        Ok(found || matches!(which, Notifications::Of(_)))
    }

    async fn delete_notification(&self, owner: AccountId, id: NotificationId) -> StoreResult<bool> {
        let mut state = self.available()?;
        let before = state.notifications.len();
        state
            .notifications
            .retain(|stored| !(stored.owner == owner && stored.record.id == id));
        Ok(state.notifications.len() < before)
    }

    async fn delete_read(&self, owner: AccountId, kinds: &[NotificationKind]) -> StoreResult<()> {
        let which = Notifications::Of(kinds);
        self.available()?.notifications.retain(|stored| {
            !(stored.owner == owner && stored.record.read && which.names(&stored.record))
        });
        Ok(())
    }

    async fn delete_stale(&self, created_before: Timestamp) -> StoreResult<()> {
        self.available()?
            .notifications
            .retain(|stored| stored.record.created_at >= created_before);
        Ok(())
    }
}
