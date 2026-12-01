//! Exact units the API answers in, and how the ledger's amounts become them. Only presentation ratios
//! use floating point.

use serde::{Deserialize, Deserializer, Serialize, Serializer, de::Error};

use super::PortfolioError;
use crate::{
    schema::{self, named_schema},
    wallets::units::{Fixed, Unreadable},
};

macro_rules! fixed {
    ($name:ident, $digits:literal, $signed:literal, $limit:literal, $pattern:literal, $description:literal) => {
        #[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
        pub struct $name(i64);

        impl $name {
            pub const SCALE: i64 = 10_i64.pow($digits);
            pub const MAX: i64 = $limit;

            pub fn new(units: i64) -> Result<Self, PortfolioError> {
                if (-Self::MAX..=Self::MAX).contains(&units) {
                    Ok(Self(units))
                } else {
                    Err(PortfolioError)
                }
            }

            pub const fn units(self) -> i64 {
                self.0
            }

            pub fn decimal(self) -> String {
                let absolute = self.0.unsigned_abs();
                let scale = Self::SCALE as u64;
                format!(
                    "{}{}.{:0width$}",
                    if self.0 < 0 { "-" } else { "" },
                    absolute / scale,
                    absolute % scale,
                    width = $digits,
                )
            }
        }

        // Journal snapshots round-trip canonical fixed decimals without floating point.
        impl<'de> Deserialize<'de> for $name {
            fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                let text = String::deserialize(deserializer)?;
                let (whole, fraction) = text
                    .split_once('.')
                    .ok_or_else(|| D::Error::custom("invalid fixed decimal"))?;
                if fraction.len() != $digits as usize
                    || !fraction.bytes().all(|c| c.is_ascii_digit())
                {
                    return Err(D::Error::custom("invalid fixed decimal"));
                }
                let negative = whole.starts_with('-');
                let units = whole
                    .trim_start_matches('-')
                    .parse::<i64>()
                    .ok()
                    .and_then(|whole| whole.checked_mul(Self::SCALE))
                    .and_then(|whole| {
                        fraction
                            .parse::<i64>()
                            .ok()
                            .and_then(|fraction| whole.checked_add(fraction))
                    })
                    .and_then(|value| {
                        if negative {
                            value.checked_neg()
                        } else {
                            Some(value)
                        }
                    })
                    .and_then(|value| Self::new(value).ok())
                    .filter(|value| value.decimal() == text && ($signed || value.units() >= 0))
                    .ok_or_else(|| D::Error::custom("invalid fixed decimal"))?;
                Ok(units)
            }
        }

        impl Serialize for $name {
            fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                serializer.serialize_str(&self.decimal())
            }
        }

        named_schema!(
            $name,
            schema::string()
                .pattern(Some($pattern))
                .max_length(Some(24))
                .description(Some($description))
        );
    };
}

fixed!(
    PortfolioAmount,
    2,
    true,
    100_000_000_000_000,
    "^-?(0|[1-9][0-9]{0,12})\\.[0-9]{2}$",
    "USD amount as a decimal string, two fractional digits. Calculated in integer cents."
);
fixed!(
    PortfolioPrice,
    8,
    false,
    10_000_000_000_000_000,
    "^(0|[1-9][0-9]{0,8})\\.[0-9]{8}$",
    "Nonnegative USD price, eight fractional digits."
);
fixed!(
    PortfolioQuantity,
    6,
    false,
    9_000_000_000_000_000,
    "^(0|[1-9][0-9]{0,9})\\.[0-9]{6}$",
    "Nonnegative base-asset quantity, six fractional digits."
);

impl PortfolioAmount {
    pub const ZERO: Self = Self(0);

    pub fn checked_add(self, other: Self) -> Result<Self, PortfolioError> {
        Self::new(self.0.checked_add(other.0).ok_or(PortfolioError)?)
    }

    pub fn checked_sub(self, other: Self) -> Result<Self, PortfolioError> {
        Self::new(self.0.checked_sub(other.0).ok_or(PortfolioError)?)
    }

    pub fn sum(values: impl IntoIterator<Item = Self>) -> Result<Self, PortfolioError> {
        values.into_iter().try_fold(Self::ZERO, Self::checked_add)
    }
}

/// Nearest integer, ties away from zero. No intermediate amount goes through f64.
fn rounded(numerator: i128, denominator: i128) -> Result<i64, PortfolioError> {
    if denominator <= 0 {
        return Err(PortfolioError);
    }
    let absolute = numerator.checked_abs().ok_or(PortfolioError)?;
    let result = absolute
        .checked_add(denominator / 2)
        .ok_or(PortfolioError)?
        / denominator;
    i64::try_from(result * numerator.signum()).map_err(|_| PortfolioError)
}

impl From<Unreadable> for PortfolioError {
    fn from(_: Unreadable) -> Self {
        Self
    }
}

/// `value` in units of `scale` to the whole, rounded half away from zero.
fn scaled(value: Fixed, scale: i64) -> Result<i64, PortfolioError> {
    rounded(
        i128::from(value.units()) * i128::from(scale),
        i128::from(Fixed::SCALE),
    )
}

pub(super) fn cents(value: Fixed) -> Result<PortfolioAmount, PortfolioError> {
    PortfolioAmount::new(scaled(value, PortfolioAmount::SCALE)?)
}

pub(super) fn price(value: Fixed) -> Result<PortfolioPrice, PortfolioError> {
    PortfolioPrice::new(scaled(value.abs()?, PortfolioPrice::SCALE)?)
}

pub(super) fn quantity(value: Fixed) -> Result<PortfolioQuantity, PortfolioError> {
    PortfolioQuantity::new(scaled(value.abs()?, PortfolioQuantity::SCALE)?)
}

/// A quantity of a token, with its sign.
pub(super) fn balance(value: Fixed) -> Result<PortfolioQuantity, PortfolioError> {
    PortfolioQuantity::new(scaled(value, PortfolioQuantity::SCALE)?)
}

/// A sum that is unknown when any part of it is.
pub(super) fn whole_sum(
    values: impl Iterator<Item = Option<Fixed>>,
) -> Result<Option<PortfolioAmount>, PortfolioError> {
    let mut sum = Fixed::ZERO;
    for value in values {
        let Some(value) = value else { return Ok(None) };
        sum = sum.plus(value)?;
    }
    Ok(Some(cents(sum)?))
}

#[cfg(test)]
mod journal_round_trips {
    use super::*;
    #[test]
    fn captured_decimals_round_trip_exactly_and_refuse_noncanonical_values() {
        for units in [0, 1, -1, PortfolioAmount::MAX, -PortfolioAmount::MAX] {
            let amount = PortfolioAmount::new(units).unwrap();
            assert_eq!(
                serde_json::from_str::<PortfolioAmount>(&serde_json::to_string(&amount).unwrap())
                    .unwrap(),
                amount
            );
        }
        for text in [
            "1.001",
            "01.00",
            "-0.00",
            "1000000000001.00",
            "NaN",
            "1e3",
            "--1.00",
        ] {
            assert!(
                serde_json::from_value::<PortfolioAmount>(serde_json::json!(text)).is_err(),
                "{text}"
            );
        }
        assert!(
            serde_json::from_value::<PortfolioPrice>(serde_json::json!("-1.00000000")).is_err()
        );
        assert!(
            serde_json::from_value::<PortfolioQuantity>(serde_json::json!("-1.000000")).is_err()
        );
    }
}
