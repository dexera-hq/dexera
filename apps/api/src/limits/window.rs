//! Exact limits: what their statement counts, and what it answers.

use super::{Exact, Limit};
use crate::{clock::Timestamp, error::ApiError};

/// An exact limit as of one moment: what its statement counts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Window {
    limit: Exact,
    pub now: Timestamp,
}

impl Window {
    pub const fn new(limit: Exact, now: Timestamp) -> Self {
        Self { limit, now }
    }

    /// Rows created at or after this count. What is exactly `per` old no longer does, so a retry at
    /// the moment a refusal named is admitted.
    pub fn since(&self) -> Timestamp {
        self.now - self.limit.quota().per + Timestamp::RESOLUTION
    }

    pub const fn max(&self) -> u32 {
        self.limit.quota().max
    }

    /// The refusal once `counted`, the `max`th newest row, leaves the window. Without one the row
    /// left meanwhile, and trying again at once may work.
    pub fn full(&self, counted: Option<Timestamp>) -> Full {
        Full {
            limit: self.limit,
            until: counted.map_or(self.now, |at| at + self.limit.quota().per),
        }
    }

    /// How a window with these rows stands: `None` while it has room. For the stores in memory.
    pub fn of(&self, times: impl Iterator<Item = Timestamp>) -> Option<Full> {
        let mut counted: Vec<Timestamp> = times.filter(|at| *at >= self.since()).collect();
        counted.sort_unstable_by(|a, b| b.cmp(a));
        let last = usize::try_from(self.max()).ok()?.checked_sub(1)?;
        counted.get(last).map(|at| self.full(Some(*at)))
    }
}

/// An exact limit that has no room, and until when.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Full {
    pub limit: Exact,
    pub until: Timestamp,
}

impl Full {
    /// Of two, the one that holds longest; the same request can meet several.
    pub fn longest(refusals: impl IntoIterator<Item = Option<Self>>) -> Option<Self> {
        refusals.into_iter().flatten().max_by_key(|full| full.until)
    }

    pub(crate) fn refusal(self, now: Timestamp) -> ApiError {
        Limit::from(self.limit).refusal(now.until(self.until))
    }
}

/// What a statement that counts an exact limit answers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[must_use]
pub enum Admission<T = ()> {
    Admitted(T),
    Refused(Full),
}

impl<T> Admission<T> {
    pub(crate) fn admitted(self, now: Timestamp) -> Result<T, ApiError> {
        match self {
            Self::Admitted(done) => Ok(done),
            Self::Refused(full) => Err(full.refusal(now)),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn a_full_window_reopens_exactly_when_it_says() {
        let start = Timestamp::from_unix_ms(1_800_000_000_000);
        let limit = Exact::PostMessage;
        let times = || (0..limit.quota().max).map(|n| start + Duration::from_secs(n.into()));
        let now = start + Duration::from_secs(40);
        let full = Window::new(limit, now).of(times()).unwrap();
        assert_eq!(full.until, start + limit.quota().per);
        let before = full.until - Timestamp::RESOLUTION;
        assert!(Window::new(limit, before).of(times()).is_some());
        assert_eq!(Window::new(limit, full.until).of(times()), None);
        assert_eq!(Window::new(limit, now).of(times().skip(1)), None);
    }

    #[test]
    fn the_longest_wait_is_the_one_told() {
        let full = |limit, ms| {
            Some(Full {
                limit,
                until: Timestamp::from_unix_ms(ms),
            })
        };
        let long = full(Exact::EmailCode, 9);
        assert_eq!(
            Full::longest([full(Exact::ResendCode, 5), None, long]),
            long
        );
        assert_eq!(Full::longest([None]), None);
    }
}
