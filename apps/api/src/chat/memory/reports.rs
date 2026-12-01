//! Reports in memory.

use async_trait::async_trait;

use super::{Marker, MemoryChat, MemoryChatStore, StoredMessage, moderation::Logged};
use crate::{
    chat::store::MessageRecord,
    clock::Timestamp,
    limits::Window,
    moderation::{
        AuditAction,
        reports::{
            Filed, Handling, NewReport, REPORT_STANDS_FOR, ReportRecord, ReportStatus, ReportStore,
            ReporterRecord, Subject, VIEW_RECORDED_FOR,
        },
        standing::Rank,
        store::AuditRecord,
    },
    store::{AccountId, MessageId, ReportId, RoomId, StoreError, StoreResult},
};

#[derive(Debug, Clone)]
pub(super) struct StoredReport {
    key: String,
    record: ReportRecord,
    reporters: Vec<ReporterRecord>,
}

impl MemoryChat {
    fn mark_report(&mut self, room: RoomId, message: MessageId, now: Timestamp) {
        let Some(author) = self
            .rooms
            .iter()
            .find(|stored| stored.id == room)
            .map(|stored| stored.owner)
        else {
            return;
        };
        self.mark(Marker::Report, room, author, Some(message), now);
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
        let again = state.reports.iter().any(|stored| {
            stored.key == key
                && stored.reporters.iter().any(|reporter| {
                    reporter.account == report.by
                        && (stored.record.status == ReportStatus::Open
                            || reporter.at + REPORT_STANDS_FOR > report.at)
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
            Subject::Message { message: id } => {
                let Some(index) = state
                    .live(report.room, id)
                    .filter(|index| state.messages[*index].message.author != report.by)
                else {
                    return Ok(Filed::NotThere);
                };
                let stored = state.messages[index].message.clone();
                (stored.author, Some((id, stored)))
            }
            Subject::Person { person: id } if self.accounts.account(id).is_some() => (id, None),
            Subject::Person { .. } => return Ok(Filed::NotThere),
            Subject::Room {} => (room.owner, None),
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
            note: report.note.as_ref().map(|note| note.as_str().to_owned()),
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
        let unnamed = private && matches!(report.subject, Subject::Person { .. });
        let record = ReportRecord {
            id: state
                .reports
                .last()
                .map_or(ReportId::FIRST, |stored| stored.record.id.next()),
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
        before: ReportId,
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

    async fn report(&self, viewer: AccountId, id: ReportId) -> StoreResult<Option<ReportRecord>> {
        let state = self.available()?;
        Ok(state
            .reports
            .iter()
            .find(|stored| stored.record.id == id && stored.record.person != viewer)
            .map(|stored| state.report_for(stored, viewer)))
    }

    async fn reporters(&self, id: ReportId, limit: u32) -> StoreResult<Vec<ReporterRecord>> {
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
        let seen = state.audit.iter().any(|logged| {
            logged.report == Some(handling.report)
                && logged.by == handling.by
                && logged.record.action == AuditAction::ViewReport
                && logged.record.at + VIEW_RECORDED_FOR > handling.at
        });
        if handling.action == AuditAction::ViewReport && seen {
            return Ok(true);
        }
        let record = state.reports[index].record.clone();
        let reason = handling.note.as_ref().map(|note| note.as_str().to_owned());
        let entry = AuditRecord {
            seq: state.next_audit(),
            action: handling.action,
            authority: handling.authority.authority().ok_or(StoreError)?,
            actor: self.name(handling.by),
            target: record.person_name.clone(),
            room: record.room_name.clone(),
            reason: reason.clone(),
            until: None,
            role: None,
            at: handling.at,
        };
        state.audit.push(Logged {
            record: entry,
            by: handling.by,
            room: record.room,
            report: Some(handling.report),
        });
        if let Some(to) = handling.to {
            let closed = to != ReportStatus::Open;
            let name = self.name(handling.by).filter(|_| closed);
            let stored = &mut state.reports[index].record;
            stored.status = to;
            stored.handled_by = name;
            stored.handled_at = closed.then_some(handling.at);
            stored.note = reason;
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
