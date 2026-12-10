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

pub const HOUR: Duration = Duration::from_secs(60 * 60);
pub const DAY: Duration = Duration::from_secs(24 * 60 * 60);
pub const WEEK: Duration = Duration::from_secs(7 * 24 * 60 * 60);

/// `count` hours.
pub const fn hours(count: u64) -> Duration {
    Duration::from_secs(count * HOUR.as_secs())
}

/// `count` days, for retention periods and limits.
pub const fn days(count: u64) -> Duration {
    Duration::from_secs(count * DAY.as_secs())
}

/// `count` weeks.
pub const fn weeks(count: u64) -> Duration {
    Duration::from_secs(count * WEEK.as_secs())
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

    /// The UTC date it is on.
    pub const fn date(self) -> CivilDate {
        CivilDate::from_days(self.day())
    }

    /// Time from `self` until `later`; zero once `later` has passed.
    pub fn until(self, later: Self) -> Duration {
        Duration::from_millis(u64::try_from(later.0.saturating_sub(self.0)).unwrap_or(0))
    }

    /// Milliseconds since the start of its UTC day.
    pub const fn time_of_day(self) -> i64 {
        self.0.rem_euclid(DAY.as_millis() as i64)
    }

    /// The UTC hour of the day it is in, 0 to 23.
    pub const fn hour(self) -> usize {
        (self.time_of_day() / HOUR.as_millis() as i64) as usize
    }

    /// The minute of the hour it is in, 0 to 59.
    pub const fn minute(self) -> u32 {
        (self.0.div_euclid(60_000).rem_euclid(60)) as u32
    }
}

/// A stretch of time from `start` up to, not including, `end`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Span {
    pub start: Timestamp,
    pub end: Timestamp,
}

impl Span {
    /// A span that ends after it starts.
    pub fn new(start: Timestamp, end: Timestamp) -> Option<Self> {
        (start < end).then_some(Self { start, end })
    }

    pub fn length(self) -> Duration {
        self.start.until(self.end)
    }

    pub fn contains(self, at: Timestamp) -> bool {
        (self.start..self.end).contains(&at)
    }
}

/// Months as dates abbreviate them, January first.
pub const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
/// A day of the week, Monday first as ISO 8601 orders them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Weekday {
    Monday,
    Tuesday,
    Wednesday,
    Thursday,
    Friday,
    Saturday,
    Sunday,
}

impl Weekday {
    pub const ALL: [Self; 7] = [
        Self::Monday,
        Self::Tuesday,
        Self::Wednesday,
        Self::Thursday,
        Self::Friday,
        Self::Saturday,
        Self::Sunday,
    ];

    /// Monday 0 to Sunday 6.
    pub const fn index(self) -> usize {
        self as usize
    }

    /// As dates abbreviate it.
    pub const fn abbreviation(self) -> &'static str {
        match self {
            Self::Monday => "Mon",
            Self::Tuesday => "Tue",
            Self::Wednesday => "Wed",
            Self::Thursday => "Thu",
            Self::Friday => "Fri",
            Self::Saturday => "Sat",
            Self::Sunday => "Sun",
        }
    }

    pub const fn is_weekend(self) -> bool {
        matches!(self, Self::Saturday | Self::Sunday)
    }
}

/// A day of the proleptic Gregorian calendar, the one every date Dexera reads or writes is in.
/// The conversions are Howard Hinnant's `days_from_civil` and `civil_from_days`. Fields are in
/// order of significance, so dates compare as the calendar does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct CivilDate {
    pub year: i64,
    /// 1 to 12.
    pub month: i64,
    /// 1 to 31.
    pub day: i64,
}

impl CivilDate {
    pub const fn new(year: i64, month: i64, day: i64) -> Self {
        Self { year, month, day }
    }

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

    /// Its UTC midnight.
    pub const fn midnight(self) -> Timestamp {
        Timestamp(self.days() * DAY.as_millis() as i64)
    }

    /// Its day of the week.
    pub const fn weekday(self) -> Weekday {
        // 1970-01-01 was a Thursday.
        Weekday::ALL[(self.days() + 3).rem_euclid(7) as usize]
    }

    /// The date `count` days later, or earlier when negative.
    pub const fn add_days(self, count: i64) -> Self {
        Self::from_days(self.days() + count)
    }

    /// The latest `weekday` on or before it.
    pub const fn last(self, weekday: Weekday) -> Self {
        let back = (self.weekday().index() as i64 - weekday.index() as i64).rem_euclid(7);
        self.add_days(-back)
    }

    /// The earliest `weekday` on or after it.
    pub const fn next(self, weekday: Weekday) -> Self {
        let ahead = (weekday.index() as i64 - self.weekday().index() as i64).rem_euclid(7);
        self.add_days(ahead)
    }

    /// The first of its month.
    pub const fn first_of_month(self) -> Self {
        Self::new(self.year, self.month, 1)
    }

    /// The first of the month after its own.
    pub const fn next_month(self) -> Self {
        if self.month == 12 {
            Self::new(self.year + 1, 1, 1)
        } else {
            Self::new(self.year, self.month + 1, 1)
        }
    }

    /// The first of the month before its own.
    pub const fn previous_month(self) -> Self {
        if self.month == 1 {
            Self::new(self.year - 1, 12, 1)
        } else {
            Self::new(self.year, self.month - 1, 1)
        }
    }

    /// The last day of its month.
    pub const fn last_of_month(self) -> Self {
        self.next_month().add_days(-1)
    }

    /// The first of January of its year.
    pub const fn first_of_year(self) -> Self {
        Self::new(self.year, 1, 1)
    }

    /// Its month, 0 for January to 11, to index a year's months.
    pub const fn month_index(self) -> usize {
        (self.month - 1) as usize
    }

    /// Reads `YYYY-MM-DD`, refusing a day the month does not have.
    pub fn parse_iso(value: &str) -> Option<Self> {
        let mut parts = value.split('-');
        let mut part = |digits: usize| -> Option<i64> {
            let part = parts.next()?;
            (part.len() == digits && part.bytes().all(|byte| byte.is_ascii_digit()))
                .then(|| part.parse().ok())
                .flatten()
        };
        let date = Self::new(part(4)?, part(2)?, part(2)?);
        let valid = parts.next().is_none()
            && (1..=12).contains(&date.month)
            && (1..=31).contains(&date.day)
            // A day past the month's end would roll over.
            && Self::from_days(date.days()) == date;
        valid.then_some(date)
    }
}

impl std::fmt::Display for CivilDate {
    /// `YYYY-MM-DD`.
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            formatter,
            "{:04}-{:02}-{:02}",
            self.year, self.month, self.day
        )
    }
}

/// A civil time zone Dexera schedules in. Daylight time is decided by the day, which is exact for
/// every time scheduled after 03:00 local.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Zone {
    Utc,
    /// Eastern time: daylight from the second Sunday of March to the first Sunday of November.
    NewYork,
    /// UK time: summer time from the last Sunday of March to the last Sunday of October.
    London,
    /// Central European time: an hour ahead of UK time, changing on the same days.
    Frankfurt,
    /// Japan time: nine hours ahead of UTC, with no summer time.
    Tokyo,
}

impl Zone {
    /// Its offset from UTC in hours on `date`.
    pub const fn offset(self, date: CivilDate) -> i64 {
        let year = date.year;
        let days = date.days();
        match self {
            Self::Utc => 0,
            Self::NewYork => {
                let start = CivilDate::new(year, 3, 1).next(Weekday::Sunday).add_days(7);
                let end = CivilDate::new(year, 11, 1).next(Weekday::Sunday);
                if days >= start.days() && days < end.days() {
                    -4
                } else {
                    -5
                }
            }
            Self::Frankfurt => Self::London.offset(date) + 1,
            Self::Tokyo => 9,
            Self::London => {
                let start = CivilDate::new(year, 3, 1)
                    .last_of_month()
                    .last(Weekday::Sunday);
                let end = CivilDate::new(year, 10, 1)
                    .last_of_month()
                    .last(Weekday::Sunday);
                if days >= start.days() && days < end.days() {
                    1
                } else {
                    0
                }
            }
        }
    }

    /// `hour:minute` local time on `date`.
    pub const fn at(self, date: CivilDate, hour: i64, minute: i64) -> Timestamp {
        let minutes = (hour - self.offset(date)) * 60 + minute;
        Timestamp(date.midnight().0 + minutes * 60_000)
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
        assert_eq!(date(2026, 12, 7).weekday(), Weekday::Monday);
        assert_eq!(monday.date().midnight().unix_ms(), 1_796_601_600_000);
        assert_eq!(date(2000, 2, 29).days(), 11_016);
        for days in (-800_000..800_000).step_by(997) {
            assert_eq!(CivilDate::from_days(days).days(), days);
        }
    }

    #[test]
    fn dates_step_through_weeks_and_months() {
        let date = CivilDate::new;
        let monday = date(2026, 12, 7);
        assert_eq!(monday.last(Weekday::Tuesday), date(2026, 12, 1));
        assert_eq!(monday.next(Weekday::Friday), date(2026, 12, 11));
        assert_eq!(monday.last(Weekday::Monday), monday);
        assert_eq!(monday.next_month(), date(2027, 1, 1));
        assert_eq!(date(2027, 1, 13).previous_month(), date(2026, 12, 1));
        assert_eq!(date(2028, 2, 3).last_of_month(), date(2028, 2, 29));
        assert_eq!(monday.first_of_year(), date(2026, 1, 1));
        assert!(date(2026, 12, 31) < date(2027, 1, 1));
    }

    #[test]
    fn dates_read_and_write_as_iso() {
        let date = CivilDate::new(2026, 3, 9);
        assert_eq!(date.to_string(), "2026-03-09");
        assert_eq!(CivilDate::parse_iso("2026-03-09"), Some(date));
        for invalid in [
            "2026-02-30",
            "2026-13-01",
            "2026-3-09",
            "2026-03-09T00",
            "",
            "20a6-03-09",
        ] {
            assert_eq!(CivilDate::parse_iso(invalid), None, "{invalid}");
        }
    }

    #[test]
    fn zones_follow_daylight_time() {
        let date = CivilDate::new;
        // 2027-03-14 is the second Sunday of March; London changes on the 28th.
        assert_eq!(Zone::NewYork.offset(date(2027, 3, 13)), -5);
        assert_eq!(Zone::NewYork.offset(date(2027, 3, 14)), -4);
        assert_eq!(Zone::NewYork.offset(date(2027, 11, 7)), -5);
        assert_eq!(Zone::London.offset(date(2027, 3, 27)), 0);
        assert_eq!(Zone::London.offset(date(2027, 3, 28)), 1);
        assert_eq!(Zone::London.offset(date(2027, 10, 31)), 0);
        assert_eq!(
            Zone::NewYork.at(date(2026, 12, 9), 14, 0),
            date(2026, 12, 9).midnight() + hours(19)
        );
    }
}
