use serde::{Deserialize, Serialize};
use std::fmt;
use wasm_bindgen::prelude::*;

const FIXTURE: &str = include_str!("../../../fixtures/replay/fixed-point-smoke.json");
const MAX_SCALE: u32 = 18;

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

#[derive(Debug, Deserialize)]
struct SmokeFixture {
    values: Vec<FixedDecimal>,
}

#[derive(Debug, Serialize)]
struct SmokeOutput {
    schema_version: &'static str,
    algorithm_version: &'static str,
    canonical_values: Vec<String>,
    sum_units_at_scale_5: i64,
}

fn evaluate_fixture() -> SmokeOutput {
    let fixture: SmokeFixture = serde_json::from_str(FIXTURE).expect("smoke fixture must be valid");
    let sum_units_at_scale_5 = fixture
        .values
        .iter()
        .try_fold(0_i64, |sum, value| {
            let units = value
                .rescale(5)
                .expect("validated fixture scale must be at most five");
            sum.checked_add(units)
        })
        .expect("validated fixture sum must fit i64");

    SmokeOutput {
        schema_version: "1.0.0",
        algorithm_version: "foundation-v1",
        canonical_values: fixture
            .values
            .iter()
            .copied()
            .map(|value| {
                value
                    .canonical()
                    .expect("validated fixture scale must be in range")
            })
            .collect(),
        sum_units_at_scale_5,
    }
}

/// Evaluates the committed golden fixture and serializes its deterministic output.
///
/// # Panics
///
/// Panics if the repository-owned fixture is invalid or cannot be represented at scale five.
#[must_use]
pub fn smoke_output_json() -> String {
    serde_json::to_string(&evaluate_fixture()).expect("smoke output serialization must succeed")
}

#[wasm_bindgen]
/// Runs the same committed golden fixture through the WASM export.
///
/// # Panics
///
/// Panics if the repository-owned fixture is invalid or cannot be represented at scale five.
#[must_use]
pub fn wasm_smoke_output_json() -> String {
    smoke_output_json()
}

#[cfg(test)]
mod tests {
    use super::{FIXTURE, FixedDecimal, FixedDecimalError, smoke_output_json};

    const GENERATED_INSTRUMENT_CATALOG: &str =
        include_str!("../../../contracts/generated/rust/instrument-catalog.json");
    const SOURCE_INSTRUMENT_CATALOG: &str =
        include_str!("../../../fixtures/catalog/v1/fx-instrument-catalog.json");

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

    #[test]
    fn native_output_matches_the_committed_golden_fixture() {
        let fixture: serde_json::Value = serde_json::from_str(FIXTURE).expect("fixture JSON");
        let actual: serde_json::Value =
            serde_json::from_str(&smoke_output_json()).expect("output JSON");
        assert_eq!(actual, fixture["expected"]);
    }

    #[test]
    fn generated_instrument_catalog_matches_the_canonical_source() {
        let generated: serde_json::Value =
            serde_json::from_str(GENERATED_INSTRUMENT_CATALOG).expect("generated catalog JSON");
        let source: serde_json::Value =
            serde_json::from_str(SOURCE_INSTRUMENT_CATALOG).expect("source catalog JSON");
        assert_eq!(generated["catalog"], source);

        let source_hash = generated["source_sha256"]
            .as_str()
            .expect("generated catalog source hash");
        assert_eq!(source_hash.len(), 64);
        assert!(source_hash.bytes().all(|byte| byte.is_ascii_hexdigit()));

        let symbols = source["instruments"]
            .as_array()
            .expect("catalog instruments")
            .iter()
            .map(|instrument| {
                instrument["symbol"]
                    .as_str()
                    .expect("canonical instrument symbol")
            })
            .collect::<Vec<_>>();
        assert_eq!(
            symbols,
            [
                "AUD/CAD", "AUD/CHF", "AUD/JPY", "AUD/NZD", "AUD/USD", "CAD/CHF", "CAD/JPY",
                "CHF/JPY", "EUR/AUD", "EUR/CAD", "EUR/CHF", "EUR/GBP", "EUR/JPY", "EUR/NZD",
                "EUR/USD", "GBP/AUD", "GBP/CAD", "GBP/CHF", "GBP/JPY", "GBP/NZD", "GBP/USD",
                "NZD/CAD", "NZD/CHF", "NZD/JPY", "NZD/USD", "USD/CAD", "USD/CHF", "USD/JPY",
            ]
        );

        for instrument in source["instruments"]
            .as_array()
            .expect("catalog instruments")
        {
            let symbol = instrument["symbol"].as_str().expect("instrument symbol");
            assert_eq!(
                instrument["id"],
                format!("fx:{}", symbol.to_ascii_lowercase().replace('/', "-"))
            );
            assert_eq!(
                instrument["freshness_policy_id"],
                "freshness:fx-one-minute-price:v1"
            );
            assert_eq!(instrument["availability"]["state"], "unavailable");
            assert_eq!(
                instrument["availability"]["reason"],
                "provider_approval_pending"
            );
        }
    }

    #[cfg(target_arch = "wasm32")]
    mod wasm {
        use super::{FIXTURE, smoke_output_json};
        use wasm_bindgen_test::wasm_bindgen_test;

        #[wasm_bindgen_test]
        fn wasm_output_matches_the_same_golden_fixture() {
            let fixture: serde_json::Value = serde_json::from_str(FIXTURE).expect("fixture JSON");
            let actual: serde_json::Value =
                serde_json::from_str(&smoke_output_json()).expect("output JSON");
            assert_eq!(actual, fixture["expected"]);
        }
    }
}
