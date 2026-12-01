//! Who may do what to whom (ADR 0017). The whole permission matrix is here, in functions of what
//! storage knows about the actor and the target. A store reads those facts as one JSON text each,
//! and stores an action only while they still read the same, so a role, ban or ownership that
//! changed in between refuses the action instead of passing it.

use serde::{Deserialize, Serialize};

use super::{PlatformRole, RoomAction, ShutOut};
use crate::{
    clock::Timestamp,
    store::{StoreError, StoreResult},
};

/// How high someone stands. Nobody acts on someone who stands as high or higher.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Rank {
    Member = 0,
    Moderator = 1,
    Owner = 2,
    StaffModerator = 3,
    Admin = 4,
}

impl Rank {
    /// A rank as a statement computes it.
    #[cfg_attr(
        not(target_arch = "wasm32"),
        allow(dead_code, reason = "used by the D1 adapter")
    )]
    pub(crate) fn from_stored(value: u8) -> Self {
        match value {
            0 => Self::Member,
            1 => Self::Moderator,
            2 => Self::Owner,
            3 => Self::StaffModerator,
            _ => Self::Admin,
        }
    }

    /// As the audit log names it.
    pub const fn authority(self) -> &'static str {
        match self {
            Self::Member => "member",
            Self::Moderator => "moderator",
            Self::Owner => "owner",
            Self::StaffModerator => "staff_moderator",
            Self::Admin => "admin",
        }
    }
}

impl From<PlatformRole> for Rank {
    fn from(role: PlatformRole) -> Self {
        match role {
            PlatformRole::Member => Self::Member,
            PlatformRole::Moderator => Self::StaffModerator,
            PlatformRole::Admin => Self::Admin,
        }
    }
}

/// What storage knows about an account, and about it in one room, exactly as it is stored.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Facts {
    pub staff: Option<String>,
    pub suspended_until: Option<i64>,
    pub suspended_rank: Option<u8>,
    /// Absent when no room was asked about, or there is none.
    pub private: Option<u8>,
    pub owner: Option<u8>,
    pub member: u8,
    pub moderator: Option<u8>,
    pub timed_out_until: Option<i64>,
    pub timed_out_rank: Option<u8>,
    pub shut_out: Option<String>,
    pub shut_out_rank: Option<u8>,
}

/// An account's standing, on the platform and in the room asked about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Standing {
    facts: Facts,
    /// The facts as the store read them, which its writes require unchanged.
    seen: String,
    pub role: PlatformRole,
    pub shut_out: Option<ShutOut>,
}

/// Why an action is refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// The actor cannot open the room, so it does not exist for them.
    UnknownRoom,
    /// Nobody like that in the room.
    UnknownPerson,
    /// The actor stands too low.
    Forbidden,
    /// Already so, or it does not apply to them.
    Pointless,
}

/// Why someone who can open a room may not speak there.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Bar {
    /// They cannot open it.
    Outside,
    TimedOut(Timestamp),
    /// In every room.
    Suspended,
}

impl Standing {
    pub fn read(seen: String) -> StoreResult<Self> {
        let facts: Facts = serde_json::from_str(&seen).map_err(|_| StoreError)?;
        let role = match facts.staff.as_deref() {
            None => PlatformRole::Member,
            Some(role) => PlatformRole::parse(role).ok_or(StoreError)?,
        };
        let shut_out = match facts.shut_out.as_deref() {
            None => None,
            Some(kind) => Some(ShutOut::parse(kind).ok_or(StoreError)?),
        };
        Ok(Self {
            facts,
            seen,
            role,
            shut_out,
        })
    }

    pub fn of(facts: &Facts) -> StoreResult<Self> {
        Self::read(serde_json::to_string(facts).map_err(|_| StoreError)?)
    }

    pub fn seen(&self) -> &str {
        &self.seen
    }

    pub fn suspended_until(&self, now: Timestamp) -> Option<Timestamp> {
        until(self.facts.suspended_until, now)
    }

    pub fn timed_out_until(&self, now: Timestamp) -> Option<Timestamp> {
        until(self.facts.timed_out_until, now)
    }

    pub fn private(&self) -> bool {
        self.facts.private == Some(1)
    }

    pub fn owner(&self) -> bool {
        self.facts.owner == Some(1)
    }

    pub fn moderator(&self) -> bool {
        self.facts.moderator == Some(1)
    }

    pub fn member(&self) -> bool {
        self.facts.member == 1
    }

    /// In the room, or free to be: it is public, or they own or joined it, and nobody shut them
    /// out.
    pub fn can_open(&self) -> bool {
        self.facts.private.is_some()
            && self.shut_out.is_none()
            && (!self.private() || self.owner() || self.member())
    }

    fn room_rank(&self) -> Rank {
        if self.owner() {
            Rank::Owner
        } else if self.moderator() {
            Rank::Moderator
        } else {
            Rank::Member
        }
    }

    /// How high they stand when someone acts on them. A platform role protects everywhere.
    pub fn rank(&self) -> Rank {
        self.room_rank().max(self.role.into())
    }

    /// How high they stand when they act in the room. A platform role gives no power in a private
    /// room, and someone timed out, suspended or shut out has none.
    pub fn power(&self, now: Timestamp) -> Rank {
        if !self.can_open()
            || self.timed_out_until(now).is_some()
            || self.suspended_until(now).is_some()
        {
            return Rank::Member;
        }
        if self.private() {
            self.room_rank()
        } else {
            self.rank()
        }
    }

    /// How high they stand when they act on the platform as a whole.
    pub fn platform_power(&self, now: Timestamp) -> Rank {
        if self.suspended_until(now).is_some() {
            Rank::Member
        } else {
            self.role.into()
        }
    }

    /// Why they may not post, edit, react or type in the room.
    pub fn bar(&self, now: Timestamp) -> Option<Bar> {
        if !self.can_open() {
            Some(Bar::Outside)
        } else if self.suspended_until(now).is_some() {
            Some(Bar::Suspended)
        } else {
            self.timed_out_until(now).map(Bar::TimedOut)
        }
    }
}

fn until(at: Option<i64>, now: Timestamp) -> Option<Timestamp> {
    at.map(Timestamp::from_unix_ms).filter(|at| *at > now)
}

/// Whoever set a restriction, or someone as high, may change or lift it.
fn outranked(set_by: Option<u8>, power: Rank) -> bool {
    set_by.is_some_and(|rank| rank > power as u8)
}

/// What the actor may act as when they do `action` to the target in a room.
pub fn may(
    action: RoomAction,
    actor: &Standing,
    target: &Standing,
    same: bool,
    now: Timestamp,
) -> Result<Rank, Refusal> {
    if !actor.can_open() {
        return Err(Refusal::UnknownRoom);
    }
    let power = actor.power(now);
    // Who is in a private room, or was shut out of it, is all anyone there can name.
    if !target.can_open() && target.shut_out.is_none() {
        return Err(Refusal::UnknownPerson);
    }
    if same {
        return Err(Refusal::Forbidden);
    }
    let facts = &target.facts;
    match action {
        // Only an owner hands over their room, and to anyone who can take part in it.
        RoomAction::Transfer => {
            if power < Rank::Owner || !actor.owner() {
                Err(Refusal::Forbidden)
            } else if !target.can_open() || target.suspended_until(now).is_some() {
                Err(Refusal::Pointless)
            } else {
                Ok(Rank::Owner)
            }
        }
        RoomAction::MakeModerator => {
            if power < Rank::Owner || !actor.owner() || power <= target.rank() {
                Err(Refusal::Forbidden)
            } else if target.moderator()
                || !target.can_open()
                || target.suspended_until(now).is_some()
            {
                Err(Refusal::Pointless)
            } else {
                Ok(power)
            }
        }
        _ if power == Rank::Member || power <= target.rank() => Err(Refusal::Forbidden),
        RoomAction::UnmakeModerator if power < Rank::Owner => Err(Refusal::Forbidden),
        RoomAction::UnmakeModerator if !target.moderator() => Err(Refusal::Pointless),
        RoomAction::TimeOut | RoomAction::EndTimeOut
            if target.timed_out_until(now).is_some() && outranked(facts.timed_out_rank, power) =>
        {
            Err(Refusal::Forbidden)
        }
        RoomAction::EndTimeOut if target.timed_out_until(now).is_none() => Err(Refusal::Pointless),
        // A room is never left ownerless: its owner can be timed out, not shut out.
        RoomAction::Remove | RoomAction::Ban if target.owner() => Err(Refusal::Forbidden),
        RoomAction::Remove | RoomAction::Ban | RoomAction::Readmit
            if outranked(facts.shut_out_rank, power) =>
        {
            Err(Refusal::Forbidden)
        }
        RoomAction::Remove if target.shut_out.is_some() => Err(Refusal::Pointless),
        RoomAction::Ban if target.shut_out == Some(ShutOut::Banned) => Err(Refusal::Pointless),
        RoomAction::Readmit if target.shut_out.is_none() => Err(Refusal::Pointless),
        // A moderator may let someone they removed back in; a ban is for the owner to lift.
        RoomAction::Readmit if target.shut_out == Some(ShutOut::Banned) && power < Rank::Owner => {
            Err(Refusal::Forbidden)
        }
        RoomAction::TimeOut if target.shut_out.is_some() => Err(Refusal::Pointless),
        RoomAction::DeleteMessage
        | RoomAction::TimeOut
        | RoomAction::EndTimeOut
        | RoomAction::Remove
        | RoomAction::Ban
        | RoomAction::Readmit
        | RoomAction::UnmakeModerator => Ok(power),
    }
}

/// Deleting a room with everything in it: its owner, or staff when it is public.
pub fn may_delete_room(
    actor: &Standing,
    owner: &Standing,
    now: Timestamp,
) -> Result<Rank, Refusal> {
    if !actor.can_open() {
        return Err(Refusal::UnknownRoom);
    }
    if actor.owner() {
        return Ok(Rank::Owner);
    }
    let power = actor.power(now);
    if power >= Rank::StaffModerator && power > owner.rank() {
        Ok(power)
    } else {
        Err(Refusal::Forbidden)
    }
}

/// Keeping an account out of every room, or ending that.
pub fn may_suspend(
    on: bool,
    actor: &Standing,
    target: &Standing,
    same: bool,
    now: Timestamp,
) -> Result<Rank, Refusal> {
    let power = actor.platform_power(now);
    if power < Rank::StaffModerator
        || same
        || power <= target.role.into()
        || (target.suspended_until(now).is_some() && outranked(target.facts.suspended_rank, power))
    {
        Err(Refusal::Forbidden)
    } else if !on && target.suspended_until(now).is_none() {
        Err(Refusal::Pointless)
    } else {
        Ok(power)
    }
}

/// Giving an account a platform role. Admins give any role to those below them, and may step down
/// themselves; the store refuses the last one.
pub fn may_set_role(
    role: PlatformRole,
    actor: &Standing,
    target: &Standing,
    same: bool,
    now: Timestamp,
) -> Result<Rank, Refusal> {
    let power = actor.platform_power(now);
    if power != Rank::Admin || (!same && power <= target.role.into()) {
        Err(Refusal::Forbidden)
    } else if target.role == role
        || (role != PlatformRole::Member && target.suspended_until(now).is_some())
    {
        Err(Refusal::Pointless)
    } else {
        Ok(power)
    }
}

/// Reports, people and the log of the Moderation page.
pub fn is_staff(actor: &Standing, now: Timestamp) -> bool {
    actor.platform_power(now) >= Rank::StaffModerator
}
