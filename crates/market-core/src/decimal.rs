use serde::{Deserialize, Serialize};
use std::fmt;

/// Dexera's contract maximum for decimal places on any transported price.
pub const MAX_SCALE: u32 = 18;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FixedDecimalError {
    ScaleOutOfRange(u32),
    TargetScaleBelowValue { value_scale: u32, target_scale: u32 },
    Overflow,
}

impl fmt::Display for FixedDecimalError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ScaleOutOfRange(scale) => {
                write!(
                    formatter,
                    "decimal scale {scale} exceeds the maximum of {MAX_SCALE}"
                )
            }
            Self::TargetScaleBelowValue {
                value_scale,
                target_scale,
            } => write!(
                formatter,
                "target scale {target_scale} is below value scale {value_scale}"
            ),
            Self::Overflow => formatter.write_str("scaled integer arithmetic overflowed"),
        }
    }
}

impl std::error::Error for FixedDecimalError {}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FixedDecimal {
    pub units: i64,
    pub scale: u32,
}

impl FixedDecimal {
    /// Formats the scaled integer as an exact decimal string without floating-point arithmetic.
    ///
    /// # Errors
    ///
    /// Returns [`FixedDecimalError::ScaleOutOfRange`] when the value exceeds Dexera's contract
    /// maximum of 18 decimal places.
    pub fn canonical(self) -> Result<String, FixedDecimalError> {
        if self.scale > MAX_SCALE {
            return Err(FixedDecimalError::ScaleOutOfRange(self.scale));
        }
        if self.scale == 0 {
            return Ok(self.units.to_string());
        }

        let negative = self.units.is_negative();
        let absolute = self.units.unsigned_abs();
        let digits = absolute.to_string();
        let scale = usize::try_from(self.scale)
            .map_err(|_| FixedDecimalError::ScaleOutOfRange(self.scale))?;
        let padded = if digits.len() <= scale {
            format!("{}{}", "0".repeat(scale + 1 - digits.len()), digits)
        } else {
            digits
        };
        let split = padded.len() - scale;
        let sign = if negative { "-" } else { "" };
        Ok(format!("{sign}{}.{}", &padded[..split], &padded[split..]))
    }

    /// Converts the value to a greater or equal target scale.
    ///
    /// # Errors
    ///
    /// Returns an error for an out-of-contract scale, a decreasing target scale, or overflow.
    pub fn rescale(self, target_scale: u32) -> Result<i64, FixedDecimalError> {
        if self.scale > MAX_SCALE {
            return Err(FixedDecimalError::ScaleOutOfRange(self.scale));
        }
        if target_scale > MAX_SCALE {
            return Err(FixedDecimalError::ScaleOutOfRange(target_scale));
        }
        let exponent = target_scale.checked_sub(self.scale).ok_or(
            FixedDecimalError::TargetScaleBelowValue {
                value_scale: self.scale,
                target_scale,
            },
        )?;
        let factor = 10_i64
            .checked_pow(exponent)
            .ok_or(FixedDecimalError::Overflow)?;
        self.units
            .checked_mul(factor)
            .ok_or(FixedDecimalError::Overflow)
    }
}

#[cfg(test)]
mod tests {
    use super::{FixedDecimal, FixedDecimalError};

    #[test]
    fn canonical_decimal_preserves_scale_without_floats() {
        assert_eq!(
            FixedDecimal {
                units: 116_842,
                scale: 5
            }
            .canonical()
            .expect("valid decimal"),
            "1.16842"
        );
        assert_eq!(
            FixedDecimal {
                units: -4,
                scale: 2
            }
            .canonical()
            .expect("valid decimal"),
            "-0.04"
        );
        assert_eq!(
            FixedDecimal {
                units: 149_220,
                scale: 3
            }
            .canonical()
            .expect("valid decimal"),
            "149.220"
        );
    }

    #[test]
    fn decimal_contract_rejects_invalid_scales_and_overflow() {
        assert_eq!(
            FixedDecimal {
                units: 1,
                scale: 19
            }
            .canonical(),
            Err(FixedDecimalError::ScaleOutOfRange(19))
        );
        assert_eq!(
            FixedDecimal { units: 1, scale: 5 }.rescale(4),
            Err(FixedDecimalError::TargetScaleBelowValue {
                value_scale: 5,
                target_scale: 4
            })
        );
        assert_eq!(
            FixedDecimal {
                units: i64::MAX,
                scale: 0
            }
            .rescale(1),
            Err(FixedDecimalError::Overflow)
        );
    }
}
