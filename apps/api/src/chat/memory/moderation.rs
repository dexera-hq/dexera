//! Moderation in memory.

use async_trait::async_trait;

use super::{Marker, MemoryChat, MemoryChatStore};
use crate::{
    clock::Timestamp,
    moderation::{
        AuditAction, PlatformRole,
        standing::{Bar, Standing},
        store::{Acted, AuditRecord, Effect, Left, ModerationStore, Order, PersonRecord, Who},
    },
    store::{
        AccountId, AccountRecord, AuditId, MessageId, ReportId, RoomId, StoreError, StoreResult,
    },
};

/// An entry of the log, with what its filters read.
#[derive(Debug, Clone)]
pub(super) struct Logged {
    pub record: AuditRecord,
    pub by: AccountId,
    pub room: Option<RoomId>,
    pub report: Option<ReportId>,
}

impl MemoryChat {
    /// Tells the account's streams that its standing in the room changed.
    fn tell(&mut self, room: RoomId, account: AccountId, now: Timestamp) {
        self.mark(Marker::Standing, room, account, None, now);
    }

    /// The id of the next entry of the log.
    pub(super) fn next_audit(&self) -> AuditId {
        self.audit
            .last()
            .map_or(AuditId::FIRST, |logged| logged.record.seq.next())
    }
}

impl MemoryChatStore {
    /// Why the account may not speak in the room.
    pub(super) fn bar(
        &self,
        state: &MemoryChat,
        room: RoomId,
        account: AccountId,
        now: Timestamp,
    ) -> Option<Bar> {
        match self.standing(state, account, Some(room)) {
            Some(standing) => standing.bar(now),
            None => Some(Bar::Outside),
        }
    }

    pub(super) fn standing(
        &self,
        state: &MemoryChat,
        account: AccountId,
        room: Option<RoomId>,
    ) -> Option<Standing> {
        let account = self.accounts.account(account)?;
        Standing::of(&state.facts(&account, room)).ok()
    }

    pub(super) fn name(&self, account: AccountId) -> Option<String> {
        self.accounts
            .account(account)?
            .username
            .map(|name| name.as_str().to_owned())
    }

    pub(super) fn person_record(
        &self,
        state: &MemoryChat,
        account: AccountRecord,
        room: Option<RoomId>,
    ) -> StoreResult<PersonRecord> {
        Ok(PersonRecord {
            id: account.id,
            standing: Standing::of(&state.facts(&account, room))?,
            name: account.username,
            avatar: account.avatar,
        })
    }

    /// Deletes the room with everything in it.
    fn drop_room(&self, state: &mut MemoryChat, room: RoomId) {
        state.rooms.retain(|stored| stored.id != room);
        state.members.retain(|(id, _)| *id != room);
        state.held.retain(|((id, _), _)| *id != room);
        let gone: Vec<MessageId> = state
            .messages
            .iter()
            .filter(|stored| stored.message.room == room)
            .map(|stored| stored.id)
            .collect();
        state.messages.retain(|stored| stored.message.room != room);
        state
            .reactions
            .retain(|stored| !gone.contains(&stored.message));
        state.typing.retain(|mark| mark.room != room);
        self.notifications.delete_mentions(room, None);
    }
}

#[async_trait]
impl ModerationStore for MemoryChatStore {
    async fn standings(
        &self,
        actor: AccountId,
        target: AccountId,
        room: Option<RoomId>,
    ) -> StoreResult<(Option<Standing>, Option<Standing>)> {
        let standings = {
            let state = self.available()?;
            (
                self.standing(&state, actor, room),
                self.standing(&state, target, room),
            )
        };
        // Lets a test put a concurrent change between a decision and its write.
        let meanwhile = self.lock().meanwhile.take();
        if let Some(order) = meanwhile {
            self.act(&order).await?;
        }
        Ok(standings)
    }

    async fn act(&self, order: &Order) -> StoreResult<Acted> {
        let mut state = self.available()?;
        let (actor, target, room) = (order.actor, order.target, order.scope.room());
        let same = |account: AccountId, seen: &str| {
            self.standing(&state, account, order.scope.facts())
                .is_some_and(|standing| standing.seen() == seen)
        };
        if !same(actor, &order.actor_seen) || !same(target, &order.target_seen) {
            return Ok(Acted::Changed);
        }
        let room = room.and_then(|id| {
            let room = state.rooms.iter().find(|room| room.id == id)?;
            Some((
                room.id,
                room.name.as_str().to_owned(),
                room.password.is_some(),
            ))
        });
        let rank = order.authority as u8;
        let authority = order.authority.authority().ok_or(StoreError)?;
        match (&order.effect, room.as_ref().map(|(id, ..)| *id)) {
            (Effect::DeleteMessage(id), Some(room)) => {
                let Some(index) = state
                    .live(room, *id)
                    .filter(|index| state.messages[*index].message.author == target)
                else {
                    return Ok(Acted::NoMessage);
                };
                state.unsay(index, order.at);
                self.notifications.delete_mentions(room, Some(*id));
            }
            (Effect::TimeOut(until), Some(room)) => {
                state.held_mut(room, target).timed_out = until.map(|until| (until, rank));
                state
                    .typing
                    .retain(|mark| (mark.room, mark.account) != (room, target));
                state.tell(room, target, order.at);
            }
            (Effect::ShutOut(kind), Some(room)) => {
                let held = state.held_mut(room, target);
                held.shut_out = Some((*kind, rank));
                held.moderator = false;
                state.members.retain(|member| *member != (room, target));
                state
                    .typing
                    .retain(|mark| (mark.room, mark.account) != (room, target));
                self.notifications.delete_room_of(target, room);
                state.tell(room, target, order.at);
            }
            (Effect::Readmit, Some(room_id)) => {
                state.held_mut(room_id, target).shut_out = None;
                if room.as_ref().is_some_and(|(.., private)| *private) {
                    state.members.push((room_id, target));
                }
                state.tell(room_id, target, order.at);
            }
            (Effect::Moderator(on), Some(room)) => {
                state.held_mut(room, target).moderator = *on;
                state.tell(room, target, order.at);
            }
            (Effect::Transfer { max_owned }, Some(room_id)) => {
                let owned = state
                    .rooms
                    .iter()
                    .filter(|room| room.owner == target)
                    .count();
                if owned >= *max_owned as usize {
                    return Ok(Acted::RoomLimit);
                }
                for stored in &mut state.rooms {
                    if stored.id == room_id {
                        stored.owner = target;
                    }
                }
                state.held_mut(room_id, target).moderator = false;
                if room.as_ref().is_some_and(|(.., private)| *private) {
                    state.members.push((room_id, actor));
                }
                state.tell(room_id, target, order.at);
                state.tell(room_id, actor, order.at);
            }
            (Effect::DeleteRoom, Some(room)) => self.drop_room(&mut state, room),
            (Effect::Suspend(until), _) => {
                state.suspended.retain(|(id, ..)| *id != target);
                if let Some(until) = until {
                    state.suspended.push((target, *until, rank));
                }
            }
            (
                Effect::Role {
                    role,
                    stepping_down,
                },
                _,
            ) => {
                let admins = self
                    .accounts
                    .staff()
                    .into_iter()
                    .filter(|person| person.role == PlatformRole::Admin)
                    .count();
                if *stepping_down && admins < 2 {
                    return Ok(Acted::LastAdmin);
                }
                self.accounts.set_role(target, *role);
            }
            (_, None) => return Ok(Acted::Changed),
        }
        let record = AuditRecord {
            seq: state.next_audit(),
            action: order.effect.action(),
            authority,
            actor: self.name(actor),
            target: self.name(target),
            room: room.map(|(_, name, _)| name),
            reason: order
                .reason
                .as_ref()
                .map(|reason| reason.as_str().to_owned()),
            until: order.effect.until(),
            role: order.effect.role(),
            at: order.at,
        };
        state.audit.push(Logged {
            record,
            by: actor,
            room: order.scope.room(),
            report: order.report,
        });
        state.last_order = Some(order.clone());
        Ok(Acted::Done)
    }

    async fn people(
        &self,
        room: RoomId,
        now: Timestamp,
        limit: u32,
    ) -> StoreResult<Vec<PersonRecord>> {
        let state = self.available()?;
        let owner = state.rooms.iter().find(|stored| stored.id == room);
        let mut ids: Vec<AccountId> = owner.map(|room| room.owner).into_iter().collect();
        let members = state.members.iter().filter(|(id, _)| *id == room);
        let held = state.held.iter().filter(|((id, _), held)| {
            *id == room
                && (held.moderator
                    || held.shut_out.is_some()
                    || held.timed_out.is_some_and(|(until, _)| until > now))
        });
        for id in members
            .map(|(_, account)| *account)
            .chain(held.map(|((_, account), _)| *account))
        {
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        ids.into_iter()
            .filter_map(|id| self.accounts.account(id))
            .take(limit as usize)
            .map(|account| self.person_record(&state, account, Some(room)))
            .collect()
    }

    async fn person(
        &self,
        who: Who<'_>,
        room: Option<RoomId>,
    ) -> StoreResult<Option<PersonRecord>> {
        let state = self.available()?;
        let account = match who {
            Who::Id(id) => self.accounts.account(id),
            Who::Named(key) => self.accounts.account_named(key),
        };
        account
            .map(|account| self.person_record(&state, account, room))
            .transpose()
    }

    async fn staff(&self, limit: u32) -> StoreResult<Vec<PersonRecord>> {
        let state = self.available()?;
        self.accounts
            .staff()
            .into_iter()
            .take(limit as usize)
            .map(|account| self.person_record(&state, account, None))
            .collect()
    }

    async fn room_audit(
        &self,
        room: RoomId,
        before: AuditId,
        limit: u32,
    ) -> StoreResult<Vec<AuditRecord>> {
        let state = self.available()?;
        let of_reports = [
            AuditAction::ViewReport,
            AuditAction::CloseReport,
            AuditAction::ReopenReport,
        ];
        Ok(state
            .audit
            .iter()
            .rev()
            .filter(|logged| {
                let record = &logged.record;
                logged.room == Some(room)
                    && record.seq < before
                    && !of_reports.contains(&record.action)
            })
            .take(limit as usize)
            .map(|logged| logged.record.clone())
            .collect())
    }

    async fn platform_audit(
        &self,
        before: AuditId,
        limit: u32,
        admin: bool,
    ) -> StoreResult<Vec<AuditRecord>> {
        let state = self.available()?;
        let of_admins = [AuditAction::SetRole, AuditAction::ViewReport];
        Ok(state
            .audit
            .iter()
            .rev()
            .filter(|logged| {
                let record = &logged.record;
                let private = logged.room.is_some_and(|id| state.private.contains(&id));
                record.seq < before
                    && (!private || logged.report.is_some())
                    && (admin || !of_admins.contains(&record.action))
            })
            .take(limit as usize)
            .map(|logged| logged.record.clone())
            .collect())
    }

    async fn leave(&self, room: RoomId, account: AccountId, _now: Timestamp) -> StoreResult<Left> {
        let mut state = self.available()?;
        let Some(stored) = state
            .rooms
            .iter()
            .find(|stored| stored.id == room && state.visible(stored, account))
        else {
            return Ok(Left::Outside);
        };
        if stored.owner == account {
            return Ok(Left::Owner);
        }
        let public = stored.password.is_none();
        state.members.retain(|member| *member != (room, account));
        let held = state.held_mut(room, account);
        held.left = public;
        held.moderator = false;
        state
            .typing
            .retain(|mark| (mark.room, mark.account) != (room, account));
        Ok(Left::Done)
    }

    async fn return_to(&self, room: RoomId, account: AccountId) -> StoreResult<()> {
        let mut state = self.available()?;
        if state.held(room, account).left {
            state.held_mut(room, account).left = false;
        }
        Ok(())
    }

    async fn delete_stale(&self, audit_before: Timestamp, _now: Timestamp) -> StoreResult<()> {
        let mut state = self.available()?;
        state
            .audit
            .retain(|logged| logged.record.at >= audit_before);
        state.last_order = state
            .last_order
            .take()
            .filter(|order| order.at >= audit_before);
        Ok(())
    }
}
