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

    /// Milliseconds since the start of its UTC day.
    pub const fn time_of_day(self) -> i64 {
        self.0.rem_euclid(DAY.as_millis() as i64)
    }
}

/// Months as dates abbreviate them, January first.
pub const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
/// Days of the week as dates abbreviate them, Monday first.
pub const WEEKDAYS: [&str; 7] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/// A day of the proleptic Gregorian calendar, the one every date Dexera reads or writes is in.
/// The conversions are Howard Hinnant's `days_from_civil` and `civil_from_days`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CivilDate {
    pub year: i64,
    /// 1 to 12.
    pub month: i64,
    /// 1 to 31.
    pub day: i64,
}

impl CivilDate {
    /// The date of UTC day `days`, counted from 1970 as `Timestamp::day` counts.
    pub const fn from_days(days: i64) -> Self {
        let z = days + 719_468;
        let era = z.div_euclid(146_097);
        let day_of_era = z.rem_euclid(146_097);
        let year_of_era =
            (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
        let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
        let shifted = (5 * day_of_year + 2) / 153;
        let month = if shifted < 10 {
            shifted + 3
        } else {
            shifted - 9
        };
        Self {
            year: year_of_era + era * 400 + if month <= 2 { 1 } else { 0 },
            month,
            day: day_of_year - (153 * shifted + 2) / 5 + 1,
        }
    }

    /// The UTC day it is, counted from 1970.
    pub const fn days(self) -> i64 {
        let (year, month) = if self.month <= 2 {
            (self.year - 1, self.month + 9)
        } else {
            (self.year, self.month - 3)
        };
        let era = year.div_euclid(400);
        let year_of_era = year - era * 400;
        let day_of_year = (153 * month + 2) / 5 + self.day - 1;
        let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
        era * 146_097 + day_of_era - 719_468
    }

    /// Its day of the week, Monday 0 to Sunday 6.
    pub const fn weekday(self) -> usize {
        // 1970-01-01 was a Thursday.
        (self.days() + 3).rem_euclid(7) as usize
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

    #[test]
    fn civil_dates_round_trip() {
        let date = |year, month, day| CivilDate { year, month, day };
        assert_eq!(CivilDate::from_days(0), date(1970, 1, 1));
        assert_eq!(CivilDate::from_days(-1), date(1969, 12, 31));
        // 2026-12-07, a Monday, and a leap day.
        let monday = Timestamp::from_unix_ms(1_796_614_651_000);
        assert_eq!(CivilDate::from_days(monday.day()), date(2026, 12, 7));
        assert_eq!(WEEKDAYS[date(2026, 12, 7).weekday()], "Mon");
        assert_eq!(date(2000, 2, 29).days(), 11_016);
        for days in (-800_000..800_000).step_by(997) {
            assert_eq!(CivilDate::from_days(days).days(), days);
        }
    }
}
