//! Wall-clock time and timers. Timestamps are Unix milliseconds, the unit D1 stores and the
//! API returns.

use std::{
    borrow::Cow,
    ops::{Add, Sub},
    time::Duration,
};

use futures_util::future::BoxFuture;
use serde::Serialize;
use utoipa::{
    PartialSchema, ToSchema,
    openapi::{KnownFormat, ObjectBuilder, RefOr, Schema, SchemaFormat, Type},
};
use web_time::{SystemTime, UNIX_EPOCH};

/// A point in time as Unix milliseconds. Arithmetic saturates rather than overflowing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Timestamp(i64);

impl Timestamp {
    pub const fn from_unix_ms(milliseconds: i64) -> Self {
        Self(milliseconds)
    }

    pub const fn unix_ms(self) -> i64 {
        self.0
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

impl PartialSchema for Timestamp {
    fn schema() -> RefOr<Schema> {
        ObjectBuilder::new()
            .schema_type(Type::Integer)
            .format(Some(SchemaFormat::KnownFormat(KnownFormat::Int64)))
            .description(Some("Unix time in milliseconds."))
            .into()
    }
}

impl ToSchema for Timestamp {
    fn name() -> Cow<'static, str> {
        Cow::Borrowed("Timestamp")
    }
}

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
