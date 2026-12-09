//! Rate meetings of the European and Japanese central banks, read from the schedules each bank
//! publishes on its own site ([ADR 0020], the owner's decision of 2026-12-09). The page shows the
//! dates beside the other scheduled events with no credit: a meeting date is a public fact.
//!
//! A source of kind `schedule page`: one source per bank (`page`), each read about once a day on
//! its slot of the market cron (`ingest`), parsed strictly into decision days, and kept as one row
//! per bank (`store`): the meetings from today on as the page lists them, beside the past ones
//! already known, up to a year back. A page that cannot be read or holds no meeting leaves what was
//! stored. The calendar (`calendar`) reads them on every request through `MeetingServices`.
//!
//! [ADR 0020]: ../../../../../docs/decisions/0020-market-context-sources.md

pub mod ingest;
pub mod page;
pub mod store;

use std::sync::Arc;

use serde::{Deserialize, Serialize};

use self::store::MeetingStore;
use super::{CONTEXT_TTL, cache::Kept};
use crate::{
    clock::{CivilDate, Timestamp},
    error::ApiError,
    schema::wire_enum,
};

wire_enum! {
    /// A central bank whose rate decisions the calendar lists.
    CentralBank {
        /// The US Federal Reserve, from the schedule kept in code (`calendar`).
        Fed = "fed",
        /// The European Central Bank, read from its site.
        Ecb = "ecb",
        /// The Bank of Japan, read from its site.
        Boj = "boj",
    }
}

/// Banks a read returns at most: every bank read from a page, with room.
pub const MAX_BANKS: u32 = 8;
/// The most meetings a bank keeps: two years of eight, with room.
pub const MAX_MEETINGS: usize = 40;
/// Past meetings are kept this many days.
pub const KEPT_DAYS: i64 = 366;

/// One rate decision a bank's page lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Meeting {
    pub bank: CentralBank,
    /// The day the decision is announced: a meeting's last day. Stored as `YYYY-MM-DD`.
    #[serde(with = "iso_day")]
    pub day: CivilDate,
    /// New economic projections come with it.
    pub projections: bool,
}

/// A day as `YYYY-MM-DD`, as the meetings are stored.
mod iso_day {
    use serde::{Deserialize, Deserializer, Serializer, de};

    use crate::clock::CivilDate;

    pub fn serialize<S: Serializer>(day: &CivilDate, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(day)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<CivilDate, D::Error> {
        let value = String::deserialize(deserializer)?;
        CivilDate::parse_iso(&value).ok_or_else(|| de::Error::custom("invalid day"))
    }
}

/// What the calendar reads meetings from, and what an isolate keeps of them.
pub struct MeetingServices {
    pub store: Arc<dyn MeetingStore>,
    all: Kept<Arc<[Meeting]>>,
}

impl MeetingServices {
    pub fn new(store: Arc<dyn MeetingStore>) -> Self {
        Self {
            store,
            all: Kept::default(),
        }
    }

    /// Every bank's meetings, read at most once per `CONTEXT_TTL`.
    pub async fn all(&self, now: Timestamp) -> Result<Arc<[Meeting]>, ApiError> {
        self.all
            .get_or_load(now, CONTEXT_TTL, async {
                self.store
                    .meetings()
                    .await
                    .map(Arc::from)
                    .map_err(|_| ApiError::ContextUnavailable)
            })
            .await
    }
}

/// `previous` (one bank's) with `parsed` in place of every meeting from `today` on, the past ones
/// kept for `KEPT_DAYS`, in day order, at most `MAX_MEETINGS` (the latest).
pub fn merge(previous: &[Meeting], parsed: &[Meeting], today: CivilDate) -> Vec<Meeting> {
    let oldest = today.add_days(-KEPT_DAYS);
    let mut merged: Vec<Meeting> = previous
        .iter()
        .filter(|meeting| meeting.day < today && meeting.day >= oldest)
        .chain(parsed.iter().filter(|meeting| meeting.day >= oldest))
        .copied()
        .collect();
    merged.sort_by_key(|meeting| meeting.day);
    // A past day the page still lists replaces the one known.
    merged.dedup_by(|later, earlier| {
        if later.day == earlier.day {
            *earlier = *later;
            true
        } else {
            false
        }
    });
    let excess = merged.len().saturating_sub(MAX_MEETINGS);
    merged.drain(..excess);
    merged
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meeting(day: CivilDate) -> Meeting {
        Meeting {
            bank: CentralBank::Ecb,
            day,
            projections: false,
        }
    }

    #[test]
    fn the_page_replaces_what_is_ahead_and_the_past_stays() {
        let today = CivilDate::new(2026, 12, 9);
        let previous = [
            meeting(CivilDate::new(2025, 10, 30)),
            meeting(CivilDate::new(2026, 10, 29)),
            meeting(CivilDate::new(2026, 12, 18)),
        ];
        let parsed = [
            meeting(CivilDate::new(2026, 12, 17)),
            Meeting {
                projections: true,
                ..meeting(CivilDate::new(2026, 10, 29))
            },
        ];
        let merged = merge(&previous, &parsed, today);
        let days: Vec<_> = merged.iter().map(|meeting| meeting.day).collect();
        assert_eq!(
            days,
            [CivilDate::new(2026, 10, 29), CivilDate::new(2026, 12, 17)],
            "a year back, and the moved meeting replaced"
        );
        assert!(merged[0].projections);
        let many: Vec<_> = (0..60)
            .map(|week| meeting(today.add_days(week * 7)))
            .collect();
        assert_eq!(merge(&[], &many, today).len(), MAX_MEETINGS);
    }
}
