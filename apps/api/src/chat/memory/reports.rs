//! Reports and blocks in memory.

use async_trait::async_trait;

use super::{Marker, MemoryChat, MemoryChatStore, NewMessage, StoredMessage};
use crate::{
    chat::store::MessageRecord,
    clock::Timestamp,
    limits::Window,
    moderation::{
        AuditAction, Authority,
        blocks::{BlockRecord, BlockStore, Blocked},
        reports::{
            Filed, Handling, NewReport, ReportRecord, ReportStatus, ReportStore, ReporterRecord,
            Subject,
        },
        standing::Rank,
        store::{AuditRecord, Effect, NewAudit, Order},
    },
    store::{AccountId, MessageId, RoomId, StoreError, StoreResult},
};

#[derive(Debug, Clone)]
pub(super) struct StoredReport {
    key: String,
    record: ReportRecord,
    reporters: Vec<ReporterRecord>,
}

impl MemoryChat {
    pub(super) fn blocks(&self, owner: AccountId, blocked: AccountId) -> bool {
        self.blocks
            .iter()
            .any(|(by, who, _)| *by == owner && *who == blocked)
    }

    fn mark_report(&mut self, room: RoomId, message: MessageId, now: Timestamp) {
        let Some(author) = self
            .rooms
            .iter()
            .find(|stored| stored.id == room)
            .map(|stored| stored.owner)
        else {
            return;
        };
        let id = self.push(NewMessage {
            room,
            author,
            body: Marker::Report.body().to_owned(),
            reply_to: Some(message),
            created_at: Timestamp::from_unix_ms(0),
        });
        if let Some(stored) = self.messages.iter_mut().find(|stored| stored.id == id) {
            stored.deleted_at = Some(now);
        }
    }

    /// The report as `viewer` reads it.
    fn report_for(&self, stored: &StoredReport, viewer: AccountId) -> ReportRecord {
        let mut record = stored.record.clone();
        record.reports = u32::try_from(stored.reporters.len()).unwrap_or(u32::MAX);
        for reporter in &stored.reporters {
            if !record.reasons.contains(&reporter.reason) {
                record.reasons.push(reporter.reason);
            }
        }
        record.there = match (record.room, record.message) {
            (Some(room), Some(message)) => self.live(room, message).is_some(),
            _ => false,
        };
        record.own_room = self
            .rooms
            .iter()
            .any(|room| Some(room.id) == record.room && room.owner == viewer);
        record
    }
}

impl MemoryChatStore {
    /// How high the author of the message (or of the one a marker answers) stands when a report of
    /// it is open.
    pub(super) fn reported(&self, state: &MemoryChat, stored: &StoredMessage) -> Option<Rank> {
        let marker = stored.message.created_at.unix_ms() == 0;
        let id = if marker {
            stored.message.reply_to?
        } else {
            stored.id
        };
        let report = state.reports.iter().find(|report| {
            report.record.message == Some(id) && report.record.status == ReportStatus::Open
        })?;
        self.standing(state, report.record.person, Some(stored.message.room))
            .map(|standing| standing.rank())
    }
}

#[async_trait]
impl ReportStore for MemoryChatStore {
    async fn file(&self, report: &NewReport, window: Window) -> StoreResult<Filed> {
        let mut state = self.available()?;
        let key = report.key();
        let day = std::time::Duration::from_secs(24 * 60 * 60);
        let again = state.reports.iter().any(|stored| {
            stored.key == key
                && stored.reporters.iter().any(|reporter| {
                    reporter.account == report.by
                        && (stored.record.status == ReportStatus::Open
                            || reporter.at + day > report.at)
                })
        });
        if again {
            return Ok(Filed::Done);
        }
        let Some(room) = state
            .rooms
            .iter()
            .find(|room| room.id == report.room && state.visible(room, report.by))
            .cloned()
        else {
            return Ok(Filed::NotThere);
        };
        let private = room.password.is_some();
        let (person, message) = match report.subject {
            Subject::Message(id) => {
                let Some(index) = state
                    .live(report.room, id)
                    .filter(|index| state.messages[*index].message.author != report.by)
                else {
                    return Ok(Filed::NotThere);
                };
                let stored = state.messages[index].message.clone();
                (stored.author, Some((id, stored)))
            }
            Subject::Person(id) if self.accounts.account(id).is_some() => (id, None),
            Subject::Person(_) => return Ok(Filed::NotThere),
            Subject::Room => (room.owner, None),
        };
        let made = state
            .reports
            .iter()
            .flat_map(|stored| &stored.reporters)
            .filter(|reporter| reporter.account == report.by)
            .map(|reporter| reporter.at);
        if let Some(full) = window.of(made) {
            return Ok(Filed::Refused(full));
        }
        let reporter = ReporterRecord {
            account: report.by,
            name: self.name(report.by),
            reason: report.reason,
            note: report.note.clone(),
            at: report.at,
        };
        if let Some(open) = state
            .reports
            .iter_mut()
            .find(|stored| stored.key == key && stored.record.status == ReportStatus::Open)
        {
            open.reporters.push(reporter);
            return Ok(Filed::Done);
        }
        let unnamed = private && matches!(report.subject, Subject::Person(_));
        let record = ReportRecord {
            id: state
                .reports
                .last()
                .map_or(1, |stored| stored.record.id + 1),
            kind: report.subject.kind(),
            room: (!unnamed).then_some(room.id),
            room_name: (!unnamed).then(|| room.name.as_str().to_owned()),
            private: private && !unnamed,
            message: message.as_ref().map(|(id, _)| *id),
            person,
            person_name: self.name(person),
            body: message.as_ref().map(|(_, stored)| stored.body.clone()),
            sent_at: message.as_ref().map(|(_, stored)| stored.created_at),
            status: ReportStatus::Open,
            reports: 1,
            reasons: Vec::new(),
            handled_by: None,
            handled_at: None,
            note: None,
            created_at: report.at,
            there: true,
            own_room: false,
        };
        state.reports.push(StoredReport {
            key,
            record,
            reporters: vec![reporter],
        });
        if let Some((id, _)) = message {
            state.mark_report(report.room, id, report.at);
        }
        Ok(Filed::Done)
    }

    async fn queue(
        &self,
        viewer: AccountId,
        closed: bool,
        before: i64,
        limit: u32,
    ) -> StoreResult<Vec<ReportRecord>> {
        let state = self.available()?;
        Ok(state
            .reports
            .iter()
            .rev()
            .filter(|stored| {
                (stored.record.status != ReportStatus::Open) == closed
                    && stored.record.id < before
                    && stored.record.person != viewer
            })
            .take(limit as usize)
            .map(|stored| state.report_for(stored, viewer))
            .collect())
    }

    async fn report(&self, viewer: AccountId, id: i64) -> StoreResult<Option<ReportRecord>> {
        let state = self.available()?;
        Ok(state
            .reports
            .iter()
            .find(|stored| stored.record.id == id && stored.record.person != viewer)
            .map(|stored| state.report_for(stored, viewer)))
    }

    async fn reporters(&self, id: i64, limit: u32) -> StoreResult<Vec<ReporterRecord>> {
        let state = self.available()?;
        Ok(state
            .reports
            .iter()
            .find(|stored| stored.record.id == id)
            .map(|stored| {
                let reporters = stored.reporters.iter();
                reporters.take(limit as usize).cloned().collect()
            })
            .unwrap_or_default())
    }

    async fn in_room(
        &self,
        viewer: AccountId,
        room: RoomId,
        rank: Rank,
        limit: u32,
    ) -> StoreResult<Vec<ReportRecord>> {
        let state = self.available()?;
        Ok(state
            .reports
            .iter()
            .rev()
            .filter(|stored| {
                let record = &stored.record;
                record.room == Some(room)
                    && record.message.is_some()
                    && record.status == ReportStatus::Open
                    && record.person != viewer
                    && self
                        .standing(&state, record.person, Some(room))
                        .is_some_and(|standing| rank > standing.rank())
            })
            .take(limit as usize)
            .map(|stored| state.report_for(stored, viewer))
            .collect())
    }

    async fn handle(&self, handling: &Handling) -> StoreResult<bool> {
        let mut state = self.available()?;
        let same = self
            .standing(&state, handling.by, None)
            .is_some_and(|standing| standing.seen() == handling.seen);
        let Some(index) = state.reports.iter().position(|stored| {
            stored.record.id == handling.report
                && stored.record.person != handling.by
                && stored.record.status == handling.from
        }) else {
            return Ok(false);
        };
        let open = state.reports.iter().any(|stored| {
            stored.key == state.reports[index].key && stored.record.status == ReportStatus::Open
        });
        if !same || (handling.action == AuditAction::ReopenReport && open) {
            return Ok(false);
        }
        let hour = std::time::Duration::from_secs(60 * 60);
        let seen = state.audit.iter().any(|(order, record)| {
            order.audit.report == Some(handling.report)
                && order.audit.actor == handling.by
                && record.action == AuditAction::ViewReport
                && record.at + hour > handling.at
        });
        if handling.action == AuditAction::ViewReport && seen {
            return Ok(true);
        }
        let record = state.reports[index].record.clone();
        let entry = AuditRecord {
            seq: i64::try_from(state.audit.len() + 1).unwrap_or(i64::MAX),
            action: handling.action,
            authority: Authority::parse(handling.authority.authority()).ok_or(StoreError)?,
            actor: self.name(handling.by),
            target: record.person_name.clone(),
            room: record.room_name.clone(),
            reason: handling.note.clone(),
            until: None,
            detail: None,
            at: handling.at,
        };
        let audit = NewAudit {
            action: handling.action,
            authority: handling.authority,
            actor: handling.by,
            target: record.person,
            room: record.room,
            message: record.message,
            report: Some(handling.report),
            reason: handling.note.clone(),
            until: None,
            detail: None,
            at: handling.at,
        };
        // What the log's filters read; a report's handling has no effect of its own.
        let order = Order {
            audit,
            facts_room: None,
            actor: handling.seen.clone(),
            target: String::new(),
            effect: Effect::Readmit,
        };
        state.audit.push((order, entry));
        if let Some(to) = handling.to {
            let closed = to != ReportStatus::Open;
            let name = self.name(handling.by).filter(|_| closed);
            let stored = &mut state.reports[index].record;
            stored.status = to;
            stored.handled_by = name;
            stored.handled_at = closed.then_some(handling.at);
            stored.note.clone_from(&handling.note);
            if let (Some(room), Some(message)) = (record.room, record.message) {
                state.mark_report(room, message, handling.at);
            }
        }
        Ok(true)
    }

    async fn context(
        &self,
        room: RoomId,
        message: MessageId,
        viewer: AccountId,
        around: u32,
    ) -> StoreResult<Vec<MessageRecord>> {
        let state = self.available()?;
        let live: Vec<&StoredMessage> = state
            .messages
            .iter()
            .filter(|stored| stored.message.room == room && stored.deleted_at.is_none())
            .collect();
        let after = live.iter().filter(|stored| stored.id > message).count();
        let here = live.len() - after;
        let around = around as usize;
        Ok(live
            .iter()
            .skip(here.saturating_sub(around + 1))
            .take(here.min(around + 1) + around)
            .map(|stored| self.record(&state, stored, viewer))
            .collect())
    }

    async fn expire(&self, closed_before: Timestamp, made_before: Timestamp) -> StoreResult<()> {
        self.available()?.reports.retain(|stored| {
            stored.record.created_at >= made_before
                && stored
                    .record
                    .handled_at
                    .is_none_or(|at| at >= closed_before)
        });
        Ok(())
    }
}

#[async_trait]
impl BlockStore for MemoryChatStore {
    async fn block(
        &self,
        owner: AccountId,
        blocked: AccountId,
        now: Timestamp,
        max: u32,
    ) -> StoreResult<Blocked> {
        let mut state = self.available()?;
        if state.blocks(owner, blocked) {
            return Ok(Blocked::Done);
        }
        if owner == blocked || self.accounts.account(blocked).is_none() {
            return Ok(Blocked::Nobody);
        }
        let count = state.blocks.iter().filter(|(by, ..)| *by == owner).count();
        if count >= max as usize {
            return Ok(Blocked::Full);
        }
        state.blocks.push((owner, blocked, now));
        self.notifications
            .hide(owner, &state.said_by(blocked), true);
        Ok(Blocked::Done)
    }

    async fn unblock(&self, owner: AccountId, blocked: AccountId) -> StoreResult<()> {
        let mut state = self.available()?;
        state
            .blocks
            .retain(|(by, who, _)| (*by, *who) != (owner, blocked));
        self.notifications
            .hide(owner, &state.said_by(blocked), false);
        Ok(())
    }

    async fn blocks(&self, owner: AccountId) -> StoreResult<Vec<BlockRecord>> {
        let state = self.available()?;
        Ok(state
            .blocks
            .iter()
            .filter(|(by, ..)| *by == owner)
            .filter_map(|(_, who, at)| {
                let account = self.accounts.account(*who)?;
                Some(BlockRecord {
                    id: account.id,
                    name: account.username,
                    avatar: account.avatar,
                    at: *at,
                })
            })
            .collect())
    }
}

impl MemoryChat {
    fn said_by(&self, author: AccountId) -> Vec<MessageId> {
        self.messages
            .iter()
            .filter(|stored| stored.message.author == author)
            .map(|stored| stored.id)
            .collect()
    }
}
