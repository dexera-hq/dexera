//! Canonical UTC instants without a calendar dependency.
//!
//! Every timestamp crossing a Dexera contract is `YYYY-MM-DDTHH:MM:SS.mmmZ`. The web and worker
//! layers validate that shape with a JSON Schema pattern, but a shape-valid string can still name
//! an instant that does not exist. Parsing here rejects those instead of silently producing a
//! wrong epoch, so a bad timestamp becomes a declared input error rather than a wrong return.

use std::fmt;

/// Length of the canonical millisecond UTC form, e.g. `2026-08-12T09:00:00.000Z`.
const CANONICAL_LENGTH: usize = 24;
const MILLIS_PER_SECOND: i64 = 1_000;
const SECONDS_PER_MINUTE: i64 = 60;
const SECONDS_PER_HOUR: i64 = 3_600;
const SECONDS_PER_DAY: i64 = 86_400;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum InstantError {
    /// The string does not match `YYYY-MM-DDTHH:MM:SS.mmmZ`.
    Malformed,
    /// The string is well formed but names a calendar or clock value that does not exist.
    OutOfRange,
}

impl fmt::Display for InstantError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Malformed => {
                formatter.write_str("timestamp is not canonical millisecond UTC form")
            }
            Self::OutOfRange => formatter.write_str("timestamp names a non-existent instant"),
        }
    }
}

impl std::error::Error for InstantError {}

/// A canonical UTC instant held as milliseconds since the Unix epoch.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct CanonicalInstant {
    epoch_millis: i64,
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: i64, month: i64) -> i64 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => 0,
    }
}

/// Days from 1970-01-01 to the given proleptic Gregorian date, by integer arithmetic only.
///
/// This is Howard Hinnant's `days_from_civil`, which shifts the year so that a leap day lands at
/// the end of the shifted year and the 400-year era becomes a fixed 146097-day block.
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let shifted_year = if month <= 2 { year - 1 } else { year };
    let era = if shifted_year >= 0 {
        shifted_year
    } else {
        shifted_year - 399
    } / 400;
    let year_of_era = shifted_year - era * 400;
    let shifted_month = if month > 2 { month - 3 } else { month + 9 };
    let day_of_year = (153 * shifted_month + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

/// Reads `width` ASCII digits at `offset`, rejecting any other byte.
fn digits(bytes: &[u8], offset: usize, width: usize) -> Result<i64, InstantError> {
    let mut value = 0_i64;
    for byte in &bytes[offset..offset + width] {
        if !byte.is_ascii_digit() {
            return Err(InstantError::Malformed);
        }
        value = value * 10 + i64::from(*byte - b'0');
    }
    Ok(value)
}

impl CanonicalInstant {
    /// Parses the canonical millisecond UTC form.
    ///
    /// # Errors
    ///
    /// Returns [`InstantError::Malformed`] when the layout or separators differ from
    /// `YYYY-MM-DDTHH:MM:SS.mmmZ`, and [`InstantError::OutOfRange`] when the fields are digits but
    /// name an instant that does not exist, such as a 31st of February or a leap second.
    pub fn parse(text: &str) -> Result<Self, InstantError> {
        let bytes = text.as_bytes();
        if bytes.len() != CANONICAL_LENGTH {
            return Err(InstantError::Malformed);
        }
        for (offset, expected) in [
            (4, b'-'),
            (7, b'-'),
            (10, b'T'),
            (13, b':'),
            (16, b':'),
            (19, b'.'),
            (23, b'Z'),
        ] {
            if bytes[offset] != expected {
                return Err(InstantError::Malformed);
            }
        }

        let year = digits(bytes, 0, 4)?;
        let month = digits(bytes, 5, 2)?;
        let day = digits(bytes, 8, 2)?;
        let hour = digits(bytes, 11, 2)?;
        let minute = digits(bytes, 14, 2)?;
        let second = digits(bytes, 17, 2)?;
        let millis = digits(bytes, 20, 3)?;

        // A leap second is representable in the canonical form but is not an instant this system
        // can order or subtract, so 60 is rejected rather than folded into the next minute.
        if !(1..=12).contains(&month) || day < 1 || day > days_in_month(year, month) {
            return Err(InstantError::OutOfRange);
        }
        if hour > 23 || minute > 59 || second > 59 {
            return Err(InstantError::OutOfRange);
        }

        let days = days_from_civil(year, month, day);
        let seconds =
            days * SECONDS_PER_DAY + hour * SECONDS_PER_HOUR + minute * SECONDS_PER_MINUTE + second;
        Ok(Self {
            epoch_millis: seconds * MILLIS_PER_SECOND + millis,
        })
    }

    #[must_use]
    pub const fn epoch_millis(self) -> i64 {
        self.epoch_millis
    }

    /// Milliseconds from `earlier` to `self`, negative when `self` precedes `earlier`.
    ///
    /// Use this for any comparison against a threshold. [`Self::seconds_since`] discards the
    /// fraction, which would let an input a fraction of a second past a limit compare as inside it.
    #[must_use]
    pub const fn millis_since(self, earlier: Self) -> i64 {
        self.epoch_millis - earlier.epoch_millis
    }

    /// Whole seconds from `earlier` to `self`, negative when `self` precedes `earlier`.
    ///
    /// Truncates toward zero, so this reports an elapsed age but must not decide one: comparing a
    /// truncated age against a threshold admits everything in the discarded fraction.
    #[must_use]
    pub const fn seconds_since(self, earlier: Self) -> i64 {
        self.millis_since(earlier) / MILLIS_PER_SECOND
    }

    /// Whole minutes from `earlier` to `self`, truncating toward zero.
    #[must_use]
    pub const fn minutes_since(self, earlier: Self) -> i64 {
        self.seconds_since(earlier) / SECONDS_PER_MINUTE
    }

    /// The instant `minutes` before `self`.
    #[must_use]
    pub const fn minus_minutes(self, minutes: i64) -> Self {
        Self {
            epoch_millis: self.epoch_millis - minutes * SECONDS_PER_MINUTE * MILLIS_PER_SECOND,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{CanonicalInstant, InstantError};

    #[test]
    fn parses_the_epoch_and_known_offsets() {
        assert_eq!(
            CanonicalInstant::parse("1970-01-01T00:00:00.000Z")
                .expect("epoch")
                .epoch_millis(),
            0
        );
        assert_eq!(
            CanonicalInstant::parse("2026-08-12T09:00:00.000Z")
                .expect("instant")
                .epoch_millis(),
            1_786_525_200_000
        );
        assert_eq!(
            CanonicalInstant::parse("1969-12-31T23:59:59.999Z")
                .expect("pre-epoch instant")
                .epoch_millis(),
            -1
        );
    }

    #[test]
    fn leap_day_arithmetic_crosses_month_boundaries() {
        let leap_day = CanonicalInstant::parse("2024-02-29T00:00:00.000Z").expect("leap day");
        let march = CanonicalInstant::parse("2024-03-01T00:00:00.000Z").expect("march");
        assert_eq!(march.seconds_since(leap_day), 86_400);

        let common_year_end =
            CanonicalInstant::parse("2026-02-28T00:00:00.000Z").expect("february 28");
        let common_year_march = CanonicalInstant::parse("2026-03-01T00:00:00.000Z").expect("march");
        assert_eq!(common_year_march.seconds_since(common_year_end), 86_400);

        // 1900 is divisible by 4 but not a leap year, and 2000 is.
        assert_eq!(
            CanonicalInstant::parse("1900-02-29T00:00:00.000Z"),
            Err(InstantError::OutOfRange)
        );
        assert_eq!(
            CanonicalInstant::parse("2000-02-29T00:00:00.000Z")
                .expect("2000 is a leap year")
                .epoch_millis(),
            951_782_400_000
        );
    }

    #[test]
    fn rejects_shape_valid_but_impossible_instants() {
        for text in [
            "2026-02-30T00:00:00.000Z",
            "2026-13-01T00:00:00.000Z",
            "2026-00-01T00:00:00.000Z",
            "2026-08-00T00:00:00.000Z",
            "2026-08-12T24:00:00.000Z",
            "2026-08-12T09:60:00.000Z",
            "2026-08-12T09:00:60.000Z",
        ] {
            assert_eq!(
                CanonicalInstant::parse(text),
                Err(InstantError::OutOfRange),
                "{text} must be rejected as a non-existent instant"
            );
        }
    }

    #[test]
    fn rejects_non_canonical_layouts() {
        for text in [
            "",
            "2026-08-12T09:00:00Z",
            "2026-08-12T09:00:00.000",
            "2026-08-12T09:00:00.000+00:00",
            "2026-08-12 09:00:00.000Z",
            "2026/08/12T09:00:00.000Z",
            "20x6-08-12T09:00:00.000Z",
            "2026-08-12T09:00:00.00xZ",
        ] {
            assert_eq!(
                CanonicalInstant::parse(text),
                Err(InstantError::Malformed),
                "{text} must be rejected as non-canonical"
            );
        }
    }

    #[test]
    fn differences_truncate_toward_zero_and_stay_signed() {
        let later = CanonicalInstant::parse("2026-08-12T09:00:00.999Z").expect("later");
        let earlier = CanonicalInstant::parse("2026-08-12T09:00:00.000Z").expect("earlier");
        assert_eq!(later.seconds_since(earlier), 0);
        assert_eq!(earlier.seconds_since(later), 0);

        let base = CanonicalInstant::parse("2026-08-12T08:45:00.000Z").expect("base");
        let latest = CanonicalInstant::parse("2026-08-12T09:00:00.000Z").expect("latest");
        assert_eq!(latest.minutes_since(base), 15);
        assert_eq!(base.minutes_since(latest), -15);
        assert_eq!(latest.minus_minutes(15), base);
    }
}
