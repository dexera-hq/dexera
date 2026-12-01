//! Exact amounts as the venue writes them: decimals in eight places, in an `i64`. Dollars go up to
//! 92 billion and sizes to 92 billion units; past that a value is refused rather than rounded.

use serde::{Deserialize, Serialize};

/// A value that is malformed or too large. It names nothing, since what it was is private.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Unreadable;

#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[serde(transparent)]
pub struct Fixed(i64);

impl Fixed {
    pub const ZERO: Self = Self(0);
    const PLACES: usize = 8;
    pub const SCALE: i64 = 100_000_000;

    pub const fn units(self) -> i64 {
        self.0
    }

    pub const fn from_units(units: i64) -> Self {
        Self(units)
    }

    pub const fn sign(self) -> i64 {
        self.0.signum()
    }

    /// A plain decimal, with a sign or not. Digits past the eighth are rounded half away from zero,
    /// which the venue's own last places (1e-10 of a dollar) need. Exponents are refused.
    pub fn parse(text: &str) -> Result<Self, Unreadable> {
        let text = text.trim();
        let (negative, digits) = match text.strip_prefix('-') {
            Some(rest) => (true, rest),
            None => (false, text),
        };
        let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
        let plain = |part: &str| part.bytes().all(|b| b.is_ascii_digit());
        if whole.is_empty() || whole.len() > 18 || fraction.len() > 40 {
            return Err(Unreadable);
        }
        if !plain(whole) || !plain(fraction) {
            return Err(Unreadable);
        }
        let mut value: i128 = whole.parse().map_err(|_| Unreadable)?;
        let mut places = fraction.bytes();
        for _ in 0..Self::PLACES {
            value = value * 10 + i128::from(places.next().map_or(0, |digit| digit - b'0'));
        }
        if places.next().is_some_and(|digit| digit >= b'5') {
            value += 1;
        }
        Self::narrow(if negative { -value } else { value })
    }

    fn narrow(value: i128) -> Result<Self, Unreadable> {
        i64::try_from(value).map(Self).map_err(|_| Unreadable)
    }

    pub fn plus(self, other: Self) -> Result<Self, Unreadable> {
        self.0.checked_add(other.0).map(Self).ok_or(Unreadable)
    }

    pub fn minus(self, other: Self) -> Result<Self, Unreadable> {
        self.0.checked_sub(other.0).map(Self).ok_or(Unreadable)
    }

    pub fn negated(self) -> Result<Self, Unreadable> {
        Self::ZERO.minus(self)
    }

    pub fn abs(self) -> Result<Self, Unreadable> {
        self.0.checked_abs().map(Self).ok_or(Unreadable)
    }

    pub fn min_abs(self, other: Self) -> Result<Self, Unreadable> {
        Ok(self.abs()?.min(other.abs()?))
    }

    /// `self * other`, a price by a size.
    pub fn times(self, other: Self) -> Result<Self, Unreadable> {
        self.part(other, Self(Self::SCALE))
    }

    /// `self / other`, as a price from a notional and a size. Nothing without a divisor.
    pub fn over(self, other: Self) -> Result<Option<Self>, Unreadable> {
        if other.0 == 0 {
            return Ok(None);
        }
        self.part(Self(Self::SCALE), other).map(Some)
    }

    /// `self * numerator / denominator`, rounded half away from zero.
    pub fn part(self, numerator: Self, denominator: Self) -> Result<Self, Unreadable> {
        let product = i128::from(self.0) * i128::from(numerator.0);
        let divisor = i128::from(denominator.0);
        if divisor == 0 {
            return Err(Unreadable);
        }
        let sign = product.signum() * divisor.signum();
        let (product, divisor) = (product.abs(), divisor.abs());
        Self::narrow(sign * ((product + divisor / 2) / divisor))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixed(text: &str) -> Fixed {
        Fixed::parse(text).unwrap()
    }

    #[test]
    fn decimals_are_read_exactly() {
        assert_eq!(fixed("0").units(), 0);
        assert_eq!(fixed("-0.00000001").units(), -1);
        assert_eq!(fixed("12.5").units(), 1_250_000_000);
        assert_eq!(
            fixed("153559672.0102609992").units(),
            15_355_967_201_026_100
        );
        assert_eq!(fixed(" 1.0").units(), Fixed::SCALE);
        assert_eq!(fixed("-1.000000005").units(), -100_000_001);
        for bad in [
            "",
            "-",
            ".5",
            "1e5",
            "NaN",
            "+1",
            "1.2.3",
            "0x1",
            "--1",
            "92233720369",
            "1 2",
        ] {
            assert!(Fixed::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn products_never_overflow_or_round_toward_anyone() {
        assert_eq!(fixed("2.5").times(fixed("4")).unwrap(), fixed("10"));
        assert_eq!(
            fixed("-1").part(fixed("1"), fixed("3")).unwrap(),
            fixed("-0.33333333")
        );
        assert_eq!(fixed("10").over(fixed("4")).unwrap(), Some(fixed("2.5")));
        assert_eq!(fixed("10").over(Fixed::ZERO).unwrap(), None);
        assert!(fixed("92233720368").times(fixed("2")).is_err());
        assert!(Fixed(i64::MAX).plus(Fixed(1)).is_err());
        assert!(Fixed(i64::MIN).abs().is_err());
    }
}
