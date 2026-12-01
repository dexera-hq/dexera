//! Wall-clock time and timers. Timestamps are Unix milliseconds, the unit D1 stores and the
//! API returns.

use std::{
    ops::{Add, Sub},
    time::Duration,
};

use futures_util::future::BoxFuture;
use serde::{Deserialize, Serialize};
use utoipa::openapi::{KnownFormat, ObjectBuilder, SchemaFormat, Type};
use web_time::{SystemTime, UNIX_EPOCH};

use crate::schema::named_schema;

pub const DAY: Duration = Duration::from_secs(24 * 60 * 60);

/// `count` days, for retention periods and limits.
pub const fn days(count: u64) -> Duration {
    Duration::from_secs(count * DAY.as_secs())
}

/// A point in time as Unix milliseconds. Arithmetic saturates rather than overflowing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Timestamp(i64);

impl Timestamp {
    /// The least two timestamps can differ by.
    pub const RESOLUTION: Duration = Duration::from_millis(1);

    pub const fn from_unix_ms(milliseconds: i64) -> Self {
        Self(milliseconds)
    }

    pub const fn unix_ms(self) -> i64 {
        self.0
    }

    /// The UTC day it is in, counted from 1970.
    pub const fn day(self) -> i64 {
        self.0.div_euclid(DAY.as_millis() as i64)
    }

    /// Time from `self` until `later`; zero once `later` has passed.
    pub fn until(self, later: Self) -> Duration {
        Duration::from_millis(u64::try_from(later.0.saturating_sub(self.0)).unwrap_or(0))
    }
}

fn milliseconds(duration: Duration) -> i64 {
    i64::try_from(duration.as_millis()).unwrap_or(i64::MAX)
}

/// Whole seconds, rounded up, as the API reports waits and lifetimes.
pub fn whole_seconds(duration: Duration) -> u32 {
    u32::try_from(duration.as_millis().div_ceil(1000)).unwrap_or(u32::MAX)
}

impl Add<Duration> for Timestamp {
    type Output = Self;

    fn add(self, duration: Duration) -> Self {
        Self(self.0.saturating_add(milliseconds(duration)))
    }
}

impl Sub<Duration> for Timestamp {
    type Output = Self;

    fn sub(self, duration: Duration) -> Self {
        Self(self.0.saturating_sub(milliseconds(duration)))
    }
}

named_schema!(
    Timestamp,
    ObjectBuilder::new()
        .schema_type(Type::Integer)
        .format(Some(SchemaFormat::KnownFormat(KnownFormat::Int64)))
        .description(Some("Unix time in milliseconds."))
);

/// Wall-clock source. Tests substitute a fixed clock.
pub trait Clock: Send + Sync {
    fn now(&self) -> Timestamp;
}

/// Reads `Date.now()` in Workers and the system clock natively.
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> Timestamp {
        let elapsed = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        Timestamp(milliseconds(elapsed))
    }
}

/// Waits without blocking the isolate. Workers use `setTimeout`; tests advance a manual clock,
/// so streams that pace themselves run instantly and deterministically.
pub trait Timer: Send + Sync {
    fn sleep(&self, duration: Duration) -> BoxFuture<'static, ()>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arithmetic_saturates_and_durations_never_go_negative() {
        let start = Timestamp::from_unix_ms(1_000);
        assert_eq!((start + Duration::from_secs(2)).unix_ms(), 3_000);
        assert_eq!((start - Duration::from_secs(2)).unix_ms(), -1_000);
        assert_eq!(
            start.until(start + Duration::from_millis(1)),
            Duration::from_millis(1)
        );
        assert_eq!(
            (start + Duration::from_secs(5)).until(start),
            Duration::ZERO
        );
        assert_eq!(
            (Timestamp::from_unix_ms(i64::MAX) + Duration::from_secs(1)).unix_ms(),
            i64::MAX
        );
    }
}
