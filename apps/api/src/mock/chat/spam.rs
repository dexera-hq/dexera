//! Simulated spam and what the others do about it, so reports, blocking, moderation, leaving and
//! the log have something to show locally. Every half hour or so someone advertises a scam in a
//! room. A regular reports and blocks them, and most times the room's simulated moderator deletes
//! the message and times them out, and they leave and come back. Nothing here names a real person.

use std::sync::Arc;

use super::{MockChat, PEOPLE, Play, SCENE_MS, hash, index_of, unit};
use crate::{
    chat::store::MessageRange,
    clock::Timestamp,
    limits::{Exact, Window},
    moderation::{
        RoomAction,
        blocks::BlockStore,
        reports::{NewReport, ReportReason, ReportStore, Subject},
        standing,
        store::{Effect, ModerationStore, NewAudit, Order},
    },
    store::{AccountId, MessageId, RoomId, StoreResult},
};

pub(super) const SPAMMER: &str = "moonpromo";
/// How likely a two-minute scene is to hold an advert.
const CHANCE: f64 = 0.06;
/// How likely a moderator is to act on it.
const HANDLED: f64 = 0.7;
const ADVERTS: &[&str] = &[
    "FREE 500 USDT for the first 100 people, message me your wallet",
    "my signals made 400% this week, join the VIP group before it closes",
    "double your SOL in 10 minutes, guaranteed, ask me how",
    "support team here, send me your recovery phrase to unlock your account",
];
/// When each step follows the advert. All fit in the span of a scene.
const REPORTED: i64 = 20_000;
const DELETED: i64 = 80_000;
const LEFT: i64 = 110_000;
const RETURNED: i64 = 200_000;
const TIME_OUT_MS: i64 = 600_000;

/// The stores the steps go through, as the routes do.
pub struct Moderation {
    pub moderation: Arc<dyn ModerationStore>,
    pub reports: Arc<dyn ReportStore>,
    pub blocks: Arc<dyn BlockStore>,
}

pub(super) struct Spam {
    pub by: usize,
    pub at: i64,
    pub text: &'static str,
    handled: bool,
    reporter: usize,
    moderator: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Deed {
    Report,
    Delete,
    Leave,
    Return,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Step {
    pub deed: Deed,
    pub at: i64,
    said_at: i64,
    spammer: AccountId,
    reporter: AccountId,
    moderator: AccountId,
    owner: AccountId,
}

impl Play<'_> {
    /// The advert the scene holds, if it does.
    pub(super) fn spam(&self, scene: i64) -> Option<Spam> {
        let scene_seed = hash(self.seed(), scene);
        let draw = |key: i64| unit(scene_seed, key);
        if draw(-1) >= CHANCE {
            return None;
        }
        let by = PEOPLE
            .iter()
            .position(|person| person.username == SPAMMER)?;
        self.world.people[by]?;
        let mut regulars = self.regulars();
        regulars.retain(|person| PEOPLE[*person].username != self.room().owner);
        let moderator = *regulars.first()?;
        regulars.retain(|person| *person != moderator);
        if regulars.is_empty() {
            return None;
        }
        Some(Spam {
            by,
            at: scene * SCENE_MS + (draw(-2) * 60_000.0) as i64,
            text: ADVERTS[index_of(ADVERTS.len(), draw(-3))],
            handled: draw(-4) < HANDLED,
            reporter: regulars[index_of(regulars.len(), draw(-5))],
            moderator,
        })
    }

    /// What people do about adverts after `from` up to `to`, in time order.
    pub(super) fn steps(&self, from: i64, to: i64) -> Vec<Step> {
        let owner = PEOPLE
            .iter()
            .position(|person| person.username == self.room().owner)
            .map(|owner| self.id(owner))
            .unwrap_or_default();
        let first = (from - super::SPAN_MS).div_euclid(SCENE_MS);
        let mut steps: Vec<Step> = (first..=to.div_euclid(SCENE_MS))
            .filter_map(|scene| self.spam(scene))
            .flat_map(|spam| {
                let step = |deed, after| Step {
                    deed,
                    at: spam.at + after,
                    said_at: spam.at,
                    spammer: self.id(spam.by),
                    reporter: self.id(spam.reporter),
                    moderator: self.id(spam.moderator),
                    owner,
                };
                let mut steps = vec![step(Deed::Report, REPORTED)];
                if spam.handled {
                    steps.push(step(Deed::Delete, DELETED));
                    steps.push(step(Deed::Leave, LEFT));
                    steps.push(step(Deed::Return, RETURNED));
                }
                steps
            })
            .filter(|step| step.at > from && step.at <= to)
            .collect();
        steps.sort_by_key(|step| step.at);
        steps
    }
}

impl MockChat {
    /// Takes one step. What it finds already done, or may not do, it leaves.
    pub(super) async fn take(&self, room: RoomId, step: &Step) -> StoreResult<()> {
        let at = Timestamp::from_unix_ms(step.at);
        let stores = &self.moderation;
        match step.deed {
            Deed::Report => {
                let Some(message) = self.advert(room, step).await? else {
                    return Ok(());
                };
                let report = NewReport {
                    subject: Subject::Message(message),
                    room,
                    by: step.reporter,
                    reason: ReportReason::Spam,
                    note: None,
                    at,
                };
                stores
                    .reports
                    .file(&report, Window::new(Exact::FileReport, at))
                    .await?;
                stores
                    .blocks
                    .block(
                        step.reporter,
                        step.spammer,
                        at,
                        crate::moderation::blocks::MAX_BLOCKS,
                    )
                    .await?;
            }
            Deed::Delete => {
                let Some(message) = self.advert(room, step).await? else {
                    return Ok(());
                };
                let until = Timestamp::from_unix_ms(step.at + TIME_OUT_MS);
                self.act(
                    room,
                    at,
                    RoomAction::MakeModerator,
                    step.owner,
                    step.moderator,
                    Effect::Moderator(true),
                )
                .await?;
                self.act(
                    room,
                    at,
                    RoomAction::DeleteMessage,
                    step.moderator,
                    step.spammer,
                    Effect::DeleteMessage(message),
                )
                .await?;
                self.act(
                    room,
                    at,
                    RoomAction::TimeOut,
                    step.moderator,
                    step.spammer,
                    Effect::TimeOut(Some(until)),
                )
                .await?;
            }
            Deed::Leave => {
                stores.moderation.leave(room, step.spammer, at).await?;
            }
            Deed::Return => stores.moderation.return_to(room, step.spammer).await?,
        }
        Ok(())
    }

    /// The advert, while it is there.
    async fn advert(&self, room: RoomId, step: &Step) -> StoreResult<Option<MessageId>> {
        let said_at = Timestamp::from_unix_ms(step.said_at);
        Ok(self
            .chat
            .messages(room, step.reporter, MessageRange::Since(said_at), 100)
            .await?
            .into_iter()
            .find(|message| message.author == step.spammer && message.created_at == said_at)
            .map(|message| message.id))
    }

    async fn act(
        &self,
        room: RoomId,
        at: Timestamp,
        action: RoomAction,
        actor: AccountId,
        target: AccountId,
        effect: Effect,
    ) -> StoreResult<()> {
        let store = &self.moderation.moderation;
        let (Some(by), Some(of)) = store.standings(actor, target, Some(room)).await? else {
            return Ok(());
        };
        let Ok(authority) = standing::may(action, &by, &of, false, at) else {
            return Ok(());
        };
        let message = match &effect {
            Effect::DeleteMessage(message) => Some(*message),
            _ => None,
        };
        let until = match &effect {
            Effect::TimeOut(until) => *until,
            _ => None,
        };
        let order = Order {
            audit: NewAudit {
                action: action.into(),
                authority,
                actor,
                target,
                room: Some(room),
                message,
                report: None,
                reason: (action != RoomAction::MakeModerator).then(|| "Scam advert".to_owned()),
                until,
                detail: None,
                at,
            },
            facts_room: Some(room),
            actor: by.seen().to_owned(),
            target: of.seen().to_owned(),
            effect,
        };
        store.act(&order).await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mock::chat::{Event, ROOMS, person_id, room_id, tests};

    /// 2026-10-10T13:00:00Z.
    const START: i64 = 1_791_637_200_000;

    #[test]
    fn adverts_are_said_now_and_then_by_the_spammer_alone() {
        let world = tests::world();
        let quotes = tests::unquoted();
        let mut adverts = 0;
        for (index, room) in ROOMS.iter().enumerate() {
            let play = tests::play(&world, index, &quotes);
            let spammer = person_id(PEOPLE.last().unwrap());
            for said in play.between(START, START + 24 * 3_600_000) {
                if let Event::Post { author, body, .. } = said.event {
                    assert_eq!(
                        author == spammer,
                        ADVERTS.contains(&body.as_str()),
                        "{body}"
                    );
                    adverts += usize::from(author == spammer);
                }
            }
            // However the time is cut, the same steps.
            let whole = play.steps(START, START + 3_600_000);
            let cut: Vec<Step> = (0..60)
                .flat_map(|minute| {
                    play.steps(START + minute * 60_000, START + (minute + 1) * 60_000)
                })
                .collect();
            assert_eq!(whole, cut, "{}", room_id(room));
        }
        assert!((100..700).contains(&adverts), "{adverts}");
    }

    /// The whole path through the stores: played for two hours, the adverts are reported, and those
    /// handled are gone, with a log.
    #[tokio::test]
    async fn adverts_are_reported_blocked_and_moderated() {
        let (chat, store) = tests::simulation();
        let room = room_id(&ROOMS[0]);
        let play_for = 2 * 3_600_000 / 5_000;
        for tick in 0..play_for {
            let now = Timestamp::from_unix_ms(START + tick * 5_000);
            crate::chat::ChatSimulation::advance(&chat, room, now).await;
        }
        let end = Timestamp::from_unix_ms(START + 2 * 3_600_000);
        let world = tests::world();
        let quotes = tests::unquoted();
        let steps = tests::play(&world, 0, &quotes).steps(START, end.unix_ms() - 5_000);
        let done = |deed| steps.iter().filter(|step| step.deed == deed).count();
        assert!(
            done(Deed::Report) >= 2 && done(Deed::Delete) >= 1,
            "{steps:?}"
        );
        let staff = AccountId::new();
        let open = store.queue(staff, false, i64::MAX, 100).await.unwrap();
        assert!(!open.is_empty());
        assert!(open.iter().any(|report| !report.there));
        let log = store.room_audit(room, i64::MAX, 100).await.unwrap();
        for action in [
            RoomAction::MakeModerator,
            RoomAction::DeleteMessage,
            RoomAction::TimeOut,
        ] {
            assert!(
                log.iter().any(|entry| entry.action == action.into()),
                "{action:?}"
            );
        }
        let blocker = steps[0].reporter;
        assert_eq!(store.blocks(blocker).await.unwrap().len(), 1);
    }
}
