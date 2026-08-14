//! Committed golden fixtures, evaluated identically on every target.
//!
//! Native and WASM parity is asserted by running the same fixture through the same code on both
//! targets and comparing serialized bytes. The evaluation lives here rather than in each test so a
//! target cannot accidentally exercise a different path than the one it claims to verify.

use crate::decimal::FixedDecimal;
use crate::ranking::{RankingRequest, rank_movers_json};
use crate::returns::{ReturnsRequest, canonical_json, compute_returns_json};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const FIXED_POINT_FIXTURE: &str = include_str!("../../../fixtures/replay/fixed-point-smoke.json");
const RETURNS_FIXTURE: &str = include_str!("../../../fixtures/replay/fx-returns.json");
const RANKING_FIXTURE: &str = include_str!("../../../fixtures/replay/fx-ranking.json");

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

fn evaluate_fixed_point_fixture() -> SmokeOutput {
    let fixture: SmokeFixture =
        serde_json::from_str(FIXED_POINT_FIXTURE).expect("smoke fixture must be valid");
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

/// Evaluates the committed fixed-point fixture and serializes its deterministic output.
///
/// # Panics
///
/// Panics if the repository-owned fixture is invalid or cannot be represented at scale five.
#[must_use]
pub fn smoke_output_json() -> String {
    serde_json::to_string(&evaluate_fixed_point_fixture())
        .expect("smoke output serialization must succeed")
}

#[derive(Debug, Deserialize)]
struct ReturnsCase {
    name: String,
    request: ReturnsRequest,
    expected: Value,
}

#[derive(Debug, Deserialize)]
struct RejectedCase {
    name: String,
    request: Value,
    expected_code: String,
}

#[derive(Debug, Deserialize)]
struct MalformedCase {
    name: String,
    request_json: String,
    expected_code: String,
}

#[derive(Debug, Deserialize)]
struct ReturnsReplayFixture {
    cases: Vec<ReturnsCase>,
    rejected_requests: Vec<RejectedCase>,
    malformed_requests: Vec<MalformedCase>,
}

fn error_code_of(output: &str) -> Option<String> {
    serde_json::from_str::<Value>(output)
        .ok()?
        .get("error")?
        .get("code")?
        .as_str()
        .map(str::to_owned)
}

/// Runs every committed returns case and describes each disagreement.
///
/// An empty result means the target reproduced the fixture byte for byte. Mismatches are returned
/// rather than asserted so the native and WASM tests share one evaluation and only differ in how
/// they report.
///
/// # Panics
///
/// Panics if the repository-owned fixture cannot be parsed, which contract validation prevents.
#[must_use]
pub fn returns_replay_mismatches() -> Vec<String> {
    let fixture: ReturnsReplayFixture =
        serde_json::from_str(RETURNS_FIXTURE).expect("returns fixture must be valid");
    let mut mismatches = Vec::new();

    for case in &fixture.cases {
        let request_json =
            serde_json::to_string(&case.request).expect("parsed request must reserialize");
        let actual = compute_returns_json(&request_json);
        let expected = canonical_json(&case.expected);
        if actual != expected {
            mismatches.push(format!(
                "{}: expected {expected} but produced {actual}",
                case.name
            ));
        }
    }

    for rejected in &fixture.rejected_requests {
        let request_json =
            serde_json::to_string(&rejected.request).expect("fixture request must reserialize");
        let actual = compute_returns_json(&request_json);
        match error_code_of(&actual) {
            Some(code) if code == rejected.expected_code => {}
            _ => mismatches.push(format!(
                "{}: expected error code {} but produced {actual}",
                rejected.name, rejected.expected_code
            )),
        }
    }

    for malformed in &fixture.malformed_requests {
        let actual = compute_returns_json(&malformed.request_json);
        match error_code_of(&actual) {
            Some(code) if code == malformed.expected_code => {}
            _ => mismatches.push(format!(
                "{}: expected error code {} but produced {actual}",
                malformed.name, malformed.expected_code
            )),
        }
    }

    mismatches
}

#[derive(Debug, Deserialize)]
struct RankingCase {
    name: String,
    request: RankingRequest,
    expected: Value,
}

#[derive(Debug, Deserialize)]
struct RankingReplayFixture {
    cases: Vec<RankingCase>,
    rejected_requests: Vec<RejectedCase>,
    malformed_requests: Vec<MalformedCase>,
}

/// Runs every committed ranking case and describes each disagreement.
///
/// # Panics
///
/// Panics if the repository-owned fixture cannot be parsed, which contract validation prevents.
#[must_use]
pub fn ranking_replay_mismatches() -> Vec<String> {
    let fixture: RankingReplayFixture =
        serde_json::from_str(RANKING_FIXTURE).expect("ranking fixture must be valid");
    let mut mismatches = Vec::new();

    for case in &fixture.cases {
        let request_json =
            serde_json::to_string(&case.request).expect("parsed request must reserialize");
        let actual = rank_movers_json(&request_json);
        let expected = canonical_json(&case.expected);
        if actual != expected {
            mismatches.push(format!(
                "{}: expected {expected} but produced {actual}",
                case.name
            ));
        }
    }

    for rejected in &fixture.rejected_requests {
        let request_json =
            serde_json::to_string(&rejected.request).expect("fixture request must reserialize");
        let actual = rank_movers_json(&request_json);
        match error_code_of(&actual) {
            Some(code) if code == rejected.expected_code => {}
            _ => mismatches.push(format!(
                "{}: expected error code {} but produced {actual}",
                rejected.name, rejected.expected_code
            )),
        }
    }

    for malformed in &fixture.malformed_requests {
        let actual = rank_movers_json(&malformed.request_json);
        match error_code_of(&actual) {
            Some(code) if code == malformed.expected_code => {}
            _ => mismatches.push(format!(
                "{}: expected error code {} but produced {actual}",
                malformed.name, malformed.expected_code
            )),
        }
    }

    mismatches
}

#[cfg(test)]
mod tests {
    use super::{
        FIXED_POINT_FIXTURE, RETURNS_FIXTURE, ReturnsReplayFixture, ranking_replay_mismatches,
        returns_replay_mismatches, smoke_output_json,
    };
    use crate::instant::InstantError;
    use crate::ranking::{ExclusionReason, RankingInputError};
    use crate::returns::{
        RETURNS_ALGORITHM_VERSION, RETURNS_SCHEMA_VERSION, ReturnOutcome, ReturnTimeframe,
        ReturnsInputError,
    };
    use serde_json::Value;

    const RANKING_REPLAY_SCHEMA: &str =
        include_str!("../../../contracts/json-schema/v1/fx-ranking-replay.schema.json");
    const RETURNS_REPLAY_SCHEMA: &str =
        include_str!("../../../contracts/json-schema/v1/fx-returns-replay.schema.json");
    const GENERATED_INSTRUMENT_CATALOG: &str =
        include_str!("../../../contracts/generated/rust/instrument-catalog.json");
    const SOURCE_INSTRUMENT_CATALOG: &str =
        include_str!("../../../fixtures/catalog/v1/fx-instrument-catalog.json");

    fn fixture() -> ReturnsReplayFixture {
        serde_json::from_str(RETURNS_FIXTURE).expect("returns fixture")
    }

    #[test]
    fn native_fixed_point_output_matches_the_committed_golden_fixture() {
        let fixture: Value = serde_json::from_str(FIXED_POINT_FIXTURE).expect("fixture JSON");
        let actual: Value = serde_json::from_str(&smoke_output_json()).expect("output JSON");
        assert_eq!(actual, fixture["expected"]);
    }

    #[test]
    fn native_returns_output_matches_the_committed_golden_fixture() {
        assert_eq!(returns_replay_mismatches(), Vec::<String>::new());
    }

    #[test]
    fn native_ranking_output_matches_the_committed_golden_fixture() {
        assert_eq!(ranking_replay_mismatches(), Vec::<String>::new());
    }

    #[test]
    fn the_returns_fixture_covers_every_outcome_state() {
        let states = fixture()
            .cases
            .iter()
            .flat_map(|case| {
                case.expected["returns"]
                    .as_array()
                    .expect("expected returns array")
                    .iter()
                    .map(|cell| {
                        cell["outcome"]["state"]
                            .as_str()
                            .expect("outcome state")
                            .to_owned()
                    })
                    .collect::<Vec<_>>()
            })
            .collect::<std::collections::BTreeSet<_>>();
        assert_eq!(
            states,
            [
                "computed",
                "insufficient_window",
                "invalid_price",
                "market_closed",
                "missing_observation",
                "overflow",
                "stale_input",
            ]
            .iter()
            .map(|state| (*state).to_owned())
            .collect::<std::collections::BTreeSet<_>>(),
            "every ReturnOutcome state must be exercised by a committed case"
        );
    }

    #[test]
    fn the_returns_fixture_declares_the_supported_versions() {
        let raw: Value = serde_json::from_str(RETURNS_FIXTURE).expect("fixture JSON");
        assert_eq!(raw["schema_version"], RETURNS_SCHEMA_VERSION);
        assert_eq!(raw["algorithm_version"], RETURNS_ALGORITHM_VERSION);
    }

    #[test]
    fn the_returns_fixture_uses_the_catalog_freshness_policy() {
        let catalog: Value =
            serde_json::from_str(SOURCE_INSTRUMENT_CATALOG).expect("source catalog JSON");
        let policy = catalog["freshness_policies"]
            .as_array()
            .expect("freshness policies")
            .iter()
            .find(|policy| policy["id"] == "freshness:fx-one-minute-price:v1")
            .expect("the one-minute price policy");
        let delayed_max_age = policy["delayed_max_age_seconds"]
            .as_i64()
            .expect("delayed max age");

        // The threshold is a request input so the crate stays free of market policy, but every
        // committed case must still be graded against the catalog's real value or the fixture
        // would drift away from production behaviour unnoticed.
        for case in fixture().cases {
            assert_eq!(
                case.request.stale_after_seconds, delayed_max_age,
                "{} must grade staleness with the catalog policy",
                case.name
            );
        }
    }

    #[test]
    fn generated_instrument_catalog_matches_the_canonical_source() {
        let generated: Value =
            serde_json::from_str(GENERATED_INSTRUMENT_CATALOG).expect("generated catalog JSON");
        let source: Value =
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

    #[test]
    fn every_fixture_instrument_is_an_approved_catalog_instrument() {
        let catalog: Value =
            serde_json::from_str(SOURCE_INSTRUMENT_CATALOG).expect("source catalog JSON");
        let approved = catalog["instruments"]
            .as_array()
            .expect("catalog instruments")
            .iter()
            .map(|instrument| {
                (
                    instrument["id"].as_str().expect("id").to_owned(),
                    instrument["symbol"].as_str().expect("symbol").to_owned(),
                )
            })
            .collect::<std::collections::BTreeSet<_>>();

        for case in fixture().cases {
            for window in case.request.instruments {
                assert!(
                    approved.contains(&(window.instrument_id.clone(), window.instrument.clone())),
                    "{} is not an approved catalog instrument",
                    window.instrument_id
                );
            }
        }
    }

    /// Every input-error variant, with an exhaustive match that stops compiling if one is added
    /// without being listed here.
    fn every_input_error() -> Vec<ReturnsInputError> {
        let errors = vec![
            ReturnsInputError::UnsupportedSchemaVersion("2.0.0".to_owned()),
            ReturnsInputError::UnsupportedAlgorithmVersion("returns-v2".to_owned()),
            ReturnsInputError::PriceScaleOutOfRange(19),
            ReturnsInputError::ReturnScaleOutOfRange(1),
            ReturnsInputError::InvalidStaleThreshold(0),
            ReturnsInputError::InvalidPriceBounds {
                min_units: 0,
                max_units: 1,
            },
            ReturnsInputError::NoTimeframes,
            ReturnsInputError::NoInstruments,
            ReturnsInputError::DuplicateTimeframe(ReturnTimeframe::FiveMinutes),
            ReturnsInputError::DuplicateInstrument("fx:eur-usd".to_owned()),
            ReturnsInputError::InvalidTimestamp {
                field: "calculated_at".to_owned(),
                error: InstantError::OutOfRange,
            },
            ReturnsInputError::ObservationsNotAscending {
                instrument_id: "fx:eur-usd".to_owned(),
            },
            ReturnsInputError::ObservationAfterCalculation {
                instrument_id: "fx:eur-usd".to_owned(),
            },
            ReturnsInputError::MalformedRequest("expected value".to_owned()),
        ];
        for error in &errors {
            match error {
                ReturnsInputError::UnsupportedSchemaVersion(_)
                | ReturnsInputError::UnsupportedAlgorithmVersion(_)
                | ReturnsInputError::PriceScaleOutOfRange(_)
                | ReturnsInputError::ReturnScaleOutOfRange(_)
                | ReturnsInputError::InvalidStaleThreshold(_)
                | ReturnsInputError::InvalidPriceBounds { .. }
                | ReturnsInputError::NoTimeframes
                | ReturnsInputError::NoInstruments
                | ReturnsInputError::DuplicateTimeframe(_)
                | ReturnsInputError::DuplicateInstrument(_)
                | ReturnsInputError::InvalidTimestamp { .. }
                | ReturnsInputError::ObservationsNotAscending { .. }
                | ReturnsInputError::ObservationAfterCalculation { .. }
                | ReturnsInputError::MalformedRequest(_) => {}
            }
        }
        errors
    }

    #[test]
    fn the_contract_declares_exactly_the_codes_the_crate_can_produce() {
        let schema: Value = serde_json::from_str(RETURNS_REPLAY_SCHEMA).expect("schema JSON");
        let declared = schema["$defs"]["input_error_code"]["enum"]
            .as_array()
            .expect("declared input error codes")
            .iter()
            .map(|code| code.as_str().expect("code is a string").to_owned())
            .collect::<std::collections::BTreeSet<_>>();
        let produced = every_input_error()
            .iter()
            .map(|error| error.code().to_owned())
            .collect::<std::collections::BTreeSet<_>>();

        assert_eq!(
            produced, declared,
            "the replay contract and ReturnsInputError::code must agree"
        );
    }

    #[test]
    fn every_input_error_reports_a_distinct_code_and_a_message() {
        let errors = every_input_error();
        let codes = errors
            .iter()
            .map(ReturnsInputError::code)
            .collect::<std::collections::BTreeSet<_>>();
        assert_eq!(codes.len(), errors.len(), "codes must not be reused");
        for error in &errors {
            assert!(
                !error.to_string().is_empty(),
                "{} must describe itself",
                error.code()
            );
        }
    }

    /// Every ranking input-error variant, with an exhaustive match that stops compiling if one is
    /// added without being listed here.
    fn every_ranking_input_error() -> Vec<RankingInputError> {
        let errors = vec![
            RankingInputError::UnsupportedSchemaVersion("2.0.0".to_owned()),
            RankingInputError::UnsupportedAlgorithmVersion("ranking-v2".to_owned()),
            RankingInputError::UnsupportedLicensingSchemaVersion("2.0.0".to_owned()),
            RankingInputError::UnsupportedReturnsArtifact("schema version 2.0.0".to_owned()),
            RankingInputError::TimeframeNotInReturns(ReturnTimeframe::OneDay),
            RankingInputError::NoEligibleInstruments,
            RankingInputError::DuplicateEligibleInstrument("fx:eur-usd".to_owned()),
            RankingInputError::InvalidFreshnessThresholds {
                fresh_max_age_seconds: 900,
                delayed_max_age_seconds: 120,
            },
            RankingInputError::InvalidMinimumRanked {
                minimum_ranked: 0,
                eligible: 1,
            },
            RankingInputError::InvalidTimestamp {
                field: "ranked_at".to_owned(),
                error: InstantError::OutOfRange,
            },
            RankingInputError::RankedBeforeReturns {
                ranked_at: "2026-08-12T08:00:00.000Z".to_owned(),
                calculated_at: "2026-08-12T09:00:00.000Z".to_owned(),
            },
            RankingInputError::InconsistentReturnsArtifact("fx:eur-usd".to_owned()),
            RankingInputError::InstrumentSymbolMismatch("fx:eur-usd".to_owned()),
            RankingInputError::MalformedRequest("expected value".to_owned()),
        ];
        for error in &errors {
            match error {
                RankingInputError::UnsupportedSchemaVersion(_)
                | RankingInputError::UnsupportedAlgorithmVersion(_)
                | RankingInputError::UnsupportedLicensingSchemaVersion(_)
                | RankingInputError::UnsupportedReturnsArtifact(_)
                | RankingInputError::TimeframeNotInReturns(_)
                | RankingInputError::NoEligibleInstruments
                | RankingInputError::DuplicateEligibleInstrument(_)
                | RankingInputError::InvalidFreshnessThresholds { .. }
                | RankingInputError::InvalidMinimumRanked { .. }
                | RankingInputError::InvalidTimestamp { .. }
                | RankingInputError::RankedBeforeReturns { .. }
                | RankingInputError::InconsistentReturnsArtifact(_)
                | RankingInputError::InstrumentSymbolMismatch(_)
                | RankingInputError::MalformedRequest(_) => {}
            }
        }
        errors
    }

    /// Every exclusion reason, guarded the same way.
    fn every_exclusion_reason() -> Vec<ExclusionReason> {
        let reasons = vec![
            ExclusionReason::IntentionallyExcluded,
            ExclusionReason::CatalogUnavailable,
            ExclusionReason::LicenseWithheld,
            ExclusionReason::MarketClosed,
            ExclusionReason::SourceUnavailable,
            ExclusionReason::NoObservations,
            ExclusionReason::WindowGap,
            ExclusionReason::InsufficientWindow,
            ExclusionReason::StaleExcluded,
            ExclusionReason::ImplausiblePrice,
            ExclusionReason::Unpublishable,
            ExclusionReason::MissingReturn,
        ];
        for reason in &reasons {
            match reason {
                ExclusionReason::IntentionallyExcluded
                | ExclusionReason::CatalogUnavailable
                | ExclusionReason::LicenseWithheld
                | ExclusionReason::MarketClosed
                | ExclusionReason::SourceUnavailable
                | ExclusionReason::NoObservations
                | ExclusionReason::WindowGap
                | ExclusionReason::InsufficientWindow
                | ExclusionReason::StaleExcluded
                | ExclusionReason::ImplausiblePrice
                | ExclusionReason::Unpublishable
                | ExclusionReason::MissingReturn => {}
            }
        }
        reasons
    }

    fn declared(schema: &str, pointer: &str) -> std::collections::BTreeSet<String> {
        let schema: Value = serde_json::from_str(schema).expect("schema JSON");
        schema
            .pointer(pointer)
            .and_then(Value::as_array)
            .expect("declared enum")
            .iter()
            .map(|entry| entry.as_str().expect("enum member is a string").to_owned())
            .collect()
    }

    #[test]
    fn the_ranking_contract_declares_exactly_the_codes_the_crate_can_produce() {
        assert_eq!(
            every_ranking_input_error()
                .iter()
                .map(RankingInputError::code)
                .map(str::to_owned)
                .collect::<std::collections::BTreeSet<_>>(),
            declared(RANKING_REPLAY_SCHEMA, "/$defs/input_error_code/enum"),
            "the replay contract and RankingInputError::code must agree"
        );
    }

    #[test]
    fn the_ranking_contract_declares_exactly_the_exclusion_reasons_the_crate_can_produce() {
        assert_eq!(
            every_exclusion_reason()
                .iter()
                .map(|reason| serde_json::to_value(reason)
                    .expect("reason serializes")
                    .as_str()
                    .expect("reason is a string")
                    .to_owned())
                .collect::<std::collections::BTreeSet<_>>(),
            declared(RANKING_REPLAY_SCHEMA, "/$defs/exclusion_reason/enum"),
            "the replay contract and ExclusionReason must agree"
        );
    }

    #[test]
    fn outcome_states_serialize_under_a_stable_tag() {
        let computed = serde_json::to_value(ReturnOutcome::Computed { units: -496 })
            .expect("outcome serializes");
        assert_eq!(computed["state"], "computed");
        assert_eq!(computed["units"], -496);
    }

    #[cfg(target_arch = "wasm32")]
    mod wasm {
        use super::super::{FIXED_POINT_FIXTURE, returns_replay_mismatches, smoke_output_json};
        use serde_json::Value;
        use wasm_bindgen_test::wasm_bindgen_test;

        #[wasm_bindgen_test]
        fn wasm_fixed_point_output_matches_the_same_golden_fixture() {
            let fixture: Value = serde_json::from_str(FIXED_POINT_FIXTURE).expect("fixture JSON");
            let actual: Value = serde_json::from_str(&smoke_output_json()).expect("output JSON");
            assert_eq!(actual, fixture["expected"]);
        }

        #[wasm_bindgen_test]
        fn wasm_ranking_output_matches_the_same_golden_fixture() {
            assert_eq!(
                super::super::ranking_replay_mismatches(),
                Vec::<String>::new()
            );
        }

        #[wasm_bindgen_test]
        fn wasm_returns_output_matches_the_same_golden_fixture() {
            // The native test asserts the same equality on the same bytes, so agreement here is
            // what proves cross-target parity rather than merely internal consistency.
            assert_eq!(returns_replay_mismatches(), Vec::<String>::new());
        }
    }
}
