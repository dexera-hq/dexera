//! Exact accounting units. Only presentation ratios use floating point. The price adapter
//! converts vendor values before they reach these types; all products use checked i128.

use serde::{Serialize, Serializer};

use super::PortfolioError;
use crate::schema::{self, named_schema};

macro_rules! fixed {
    ($name:ident, $digits:literal, $limit:literal, $pattern:literal, $description:literal) => {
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
    100_000_000_000_000,
    "^-?(0|[1-9][0-9]{0,12})\\.[0-9]{2}$",
    "USD amount as a decimal string, two fractional digits. Calculated in integer cents."
);
fixed!(
    PortfolioPrice,
    8,
    10_000_000_000_000_000,
    "^(0|[1-9][0-9]{0,8})\\.[0-9]{8}$",
    "Nonnegative USD price, eight fractional digits. USDC/USD is 1 only in the local mock."
);
fixed!(
    PortfolioQuantity,
    6,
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
pub(super) fn rounded(numerator: i128, denominator: i128) -> Result<i64, PortfolioError> {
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

pub fn marked(
    entry: PortfolioPrice,
    mark: PortfolioPrice,
    quantity: PortfolioQuantity,
    short: bool,
) -> Result<PortfolioAmount, PortfolioError> {
    let difference = i128::from(mark.units()) - i128::from(entry.units());
    let product = difference
        .checked_mul(i128::from(quantity.units()))
        .ok_or(PortfolioError)?;
    PortfolioAmount::new(rounded(
        if short { -product } else { product },
        i128::from(PortfolioPrice::SCALE) * i128::from(PortfolioQuantity::SCALE)
            / i128::from(PortfolioAmount::SCALE),
    )?)
}

pub fn notional(
    price: PortfolioPrice,
    quantity: PortfolioQuantity,
) -> Result<PortfolioAmount, PortfolioError> {
    marked(PortfolioPrice::default(), price, quantity, false)
}
