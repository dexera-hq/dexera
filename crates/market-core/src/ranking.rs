//! Deterministic mover ranking over a versioned returns artifact.
//!
//! The ranking consumes a whole [`ReturnsResponse`] rather than a list of numbers, so the returns
//! algorithm version, the instant they were calculated at, their scale and each source snapshot id
//! travel with the scores by construction. A published ranking is therefore replayable from the
//! artifact it was built on.
//!
//! Exclusion is first-class. An instrument that cannot be ranked keeps a row, states why, and
//! carries no score — it is never dropped from the output and never scored as zero.

use crate::instant::{CanonicalInstant, InstantError};
use crate::returns::{
    MAX_PUBLISHED_UNITS, ReturnCell, ReturnOutcome, ReturnTimeframe, ReturnsResponse,
    canonical_json,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fmt;

pub const RANKING_SCHEMA_VERSION: &str = "1.0.0";
pub const RANKING_ALGORITHM_VERSION: &str = "ranking-v1";

const MILLIS_PER_SECOND: i128 = 1_000;

/// How materiality is measured. Versioned in the request so a published ranking records the rule
/// it was ordered by rather than leaving it implicit in the code that produced it.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MaterialityBasis {
    /// Magnitude of movement, ignoring direction. A rise and an equal-sized fall tie, and the
    /// canonical instrument code separates them.
    AbsoluteReturn,
}

/// Catalog intent for an instrument, independent of what any provider returned.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CatalogAvailability {
    Enabled,
    Unavailable,
    IntentionallyExcluded,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LicenseRestriction {
    ProcessingNotPermitted,
    StorageNotPermitted,
    DisplayNotPermitted,
    RedistributionNotPermitted,
}

/// Mirrors `contracts/json-schema/v1/licensing-state.schema.json` field for field, so a caller can
/// hand over the licensing state it already holds without reshaping it.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum LicensingState {
    Fixture {
        schema_version: String,
        fixture_id: String,
    },
    Licensed {
        schema_version: String,
        rights_reference_id: String,
    },
    Restricted {
        schema_version: String,
        rights_reference_id: String,
        restrictions: Vec<LicenseRestriction>,
    },
}

impl LicensingState {
    fn schema_version(&self) -> &str {
        match self {
            Self::Fixture { schema_version, .. }
            | Self::Licensed { schema_version, .. }
            | Self::Restricted { schema_version, .. } => schema_version,
        }
    }

    /// Whether the licence permits deriving and showing a ranking score.
    ///
    /// Only processing and display bear on a ranking. Storage and redistribution limits constrain
    /// what happens to the result afterwards, and withholding a score for them would hide a
    /// perfectly rankable instrument for a reason that does not apply.
    fn permits_ranking(&self) -> bool {
        match self {
            Self::Fixture { .. } | Self::Licensed { .. } => true,
            Self::Restricted { restrictions, .. } => !restrictions.iter().any(|restriction| {
                matches!(
                    restriction,
                    LicenseRestriction::ProcessingNotPermitted
                        | LicenseRestriction::DisplayNotPermitted
                )
            }),
        }
    }
}

/// An instrument the ranking is expected to cover. The eligible set is authoritative: an entry with
/// no matching return is reported as missing rather than silently dropped, and a return for an
/// instrument outside the set is ignored.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct EligibleInstrument {
    pub instrument_id: String,
    pub instrument: String,
    pub availability: CatalogAvailability,
    pub licensing: LicensingState,
}

/// Ages that separate a current observation from a merely delayed one, taken from the catalog's
/// freshness policy by the caller. `market-core` stays free of market policy.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct FreshnessThresholds {
    pub fresh_max_age_seconds: i64,
    pub delayed_max_age_seconds: i64,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RankingRequest {
    pub schema_version: String,
    pub algorithm_version: String,
    /// When the ranking was produced. Must not precede the returns it ranks.
    pub ranked_at: String,
    pub timeframe: ReturnTimeframe,
    pub materiality: MaterialityBasis,
    pub freshness_thresholds: FreshnessThresholds,
    /// Fewest ranked instruments for the ranking to describe the universe rather than a fragment.
    pub minimum_ranked: u32,
    pub eligible: Vec<EligibleInstrument>,
    pub returns: ReturnsResponse,
}

/// Freshness as the snapshot contract publishes it, so the API layer maps one to one.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RowFreshness {
    Fresh,
    Delayed,
    Stale,
    Partial,
    Unavailable,
    MarketClosed,
}

/// Why an instrument carries no score. Every state is reachable and none overlaps another.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ExclusionReason {
    /// The catalog deliberately keeps this instrument out of rankings.
    IntentionallyExcluded,
    /// The catalog does not have this instrument enabled yet.
    CatalogUnavailable,
    /// The licence does not permit deriving or showing a score.
    LicenseWithheld,
    MarketClosed,
    SourceUnavailable,
    NoObservations,
    /// The window is long enough but has no observation at the instant the timeframe needs.
    WindowGap,
    InsufficientWindow,
    StaleExcluded,
    ImplausiblePrice,
    /// The exact return cannot be published without changing value.
    Unpublishable,
    /// Eligible, but the returns artifact carries no cell for it at this timeframe.
    MissingReturn,
}

/// What weakens a row without excluding it. Empty means nothing qualifies the score.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UncertaintyFlag {
    /// The input was graded delayed rather than current.
    DelayedInput,
    /// Materiality tied, so the position came from the tie-break and not from the data.
    TieBrokenByCode,
}

/// A row's place in the ranking. Present only when the instrument was ranked.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RankedPlacement {
    /// Distinct for every ranked row, so a tie never produces two rows with the same rank. The tie
    /// itself stays visible through `tie_group_size`.
    pub rank: u32,
    /// Materiality under the request's basis.
    pub score_units: i64,
    /// The signed return the score was derived from.
    pub return_units: i64,
    /// How many ranked rows share this score. One means the position was decided by the data.
    pub tie_group_size: u32,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RankedRow {
    pub instrument_id: String,
    pub instrument: String,
    pub timeframe: ReturnTimeframe,
    pub freshness: RowFreshness,
    pub latest_observed_at: Option<String>,
    pub age_seconds: Option<i64>,
    pub source_snapshot_id: Option<String>,
    pub is_excluded: bool,
    pub placement: Option<RankedPlacement>,
    pub exclusion_reason: Option<ExclusionReason>,
    pub uncertainty: Vec<UncertaintyFlag>,
}

/// How much of the eligible universe carries a score.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Coverage {
    Complete {
        ranked: u32,
        eligible: u32,
    },
    Partial {
        ranked: u32,
        eligible: u32,
    },
    /// Too few ranked instruments to describe the universe at all.
    Insufficient {
        ranked: u32,
        eligible: u32,
        minimum: u32,
    },
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RankingResponse {
    pub schema_version: String,
    pub algorithm_version: String,
    pub ranked_at: String,
    pub timeframe: ReturnTimeframe,
    pub materiality: MaterialityBasis,
    pub freshness_thresholds: FreshnessThresholds,
    /// Provenance of the artifact this ranking was derived from.
    pub returns_algorithm_version: String,
    pub returns_calculated_at: String,
    pub return_scale: u32,
    pub coverage: Coverage,
    pub rows: Vec<RankedRow>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RankingInputError {
    UnsupportedSchemaVersion(String),
    UnsupportedAlgorithmVersion(String),
    UnsupportedLicensingSchemaVersion(String),
    UnsupportedReturnsArtifact(String),
    TimeframeNotInReturns(ReturnTimeframe),
    NoEligibleInstruments,
    DuplicateEligibleInstrument(String),
    InvalidFreshnessThresholds {
        fresh_max_age_seconds: i64,
        delayed_max_age_seconds: i64,
    },
    InvalidMinimumRanked {
        minimum_ranked: u32,
        eligible: u32,
    },
    InvalidTimestamp {
        field: String,
        error: InstantError,
    },
    RankedBeforeReturns {
        ranked_at: String,
        calculated_at: String,
    },
    /// A cell's reported age disagrees with its own instants, so the artifact was not produced by
    /// the calculation it claims.
    InconsistentReturnsArtifact(String),
    /// The eligible set and the artifact disagree on an instrument's canonical symbol.
    InstrumentSymbolMismatch(String),
    MalformedRequest(String),
}

impl RankingInputError {
    /// Stable machine-readable code. Callers branch on this, never on the detail text.
    #[must_use]
    pub const fn code(&self) -> &'static str {
        match self {
            Self::UnsupportedSchemaVersion(_) => "unsupported_schema_version",
            Self::UnsupportedAlgorithmVersion(_) => "unsupported_algorithm_version",
            Self::UnsupportedLicensingSchemaVersion(_) => "unsupported_licensing_schema_version",
            Self::UnsupportedReturnsArtifact(_) => "unsupported_returns_artifact",
            Self::TimeframeNotInReturns(_) => "timeframe_not_in_returns",
            Self::NoEligibleInstruments => "no_eligible_instruments",
            Self::DuplicateEligibleInstrument(_) => "duplicate_eligible_instrument",
            Self::InvalidFreshnessThresholds { .. } => "invalid_freshness_thresholds",
            Self::InvalidMinimumRanked { .. } => "invalid_minimum_ranked",
            Self::InvalidTimestamp { .. } => "invalid_timestamp",
            Self::RankedBeforeReturns { .. } => "ranked_before_returns",
            Self::InconsistentReturnsArtifact(_) => "inconsistent_returns_artifact",
            Self::InstrumentSymbolMismatch(_) => "instrument_symbol_mismatch",
            Self::MalformedRequest(_) => "malformed_request",
        }
    }
}

impl fmt::Display for RankingInputError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnsupportedSchemaVersion(version) => {
                write!(formatter, "unsupported request schema version {version}")
            }
            Self::UnsupportedAlgorithmVersion(version) => {
                write!(formatter, "unsupported algorithm version {version}")
            }
            Self::UnsupportedLicensingSchemaVersion(version) => {
                write!(formatter, "unsupported licensing schema version {version}")
            }
            Self::UnsupportedReturnsArtifact(detail) => {
                write!(formatter, "returns artifact is not usable: {detail}")
            }
            Self::TimeframeNotInReturns(timeframe) => write!(
                formatter,
                "the returns artifact does not cover {timeframe:?}"
            ),
            Self::NoEligibleInstruments => {
                formatter.write_str("at least one eligible instrument is required")
            }
            Self::DuplicateEligibleInstrument(instrument_id) => {
                write!(formatter, "instrument {instrument_id} is eligible twice")
            }
            Self::InvalidFreshnessThresholds {
                fresh_max_age_seconds,
                delayed_max_age_seconds,
            } => write!(
                formatter,
                "freshness thresholds {fresh_max_age_seconds}/{delayed_max_age_seconds} must satisfy 0 < fresh <= delayed <= {MAX_PUBLISHED_UNITS}"
            ),
            Self::InvalidMinimumRanked {
                minimum_ranked,
                eligible,
            } => write!(
                formatter,
                "minimum ranked {minimum_ranked} exceeds the {eligible} eligible instruments"
            ),
            Self::InvalidTimestamp { field, error } => write!(formatter, "{field}: {error}"),
            Self::RankedBeforeReturns {
                ranked_at,
                calculated_at,
            } => write!(
                formatter,
                "ranked_at {ranked_at} precedes the returns calculated at {calculated_at}"
            ),
            Self::InconsistentReturnsArtifact(instrument_id) => write!(
                formatter,
                "{instrument_id}: reported age disagrees with the observation instants"
            ),
            Self::InstrumentSymbolMismatch(instrument_id) => write!(
                formatter,
                "{instrument_id}: eligible symbol differs from the returns artifact"
            ),
            Self::MalformedRequest(detail) => write!(formatter, "malformed request: {detail}"),
        }
    }
}

impl std::error::Error for RankingInputError {}

#[derive(Debug, Serialize)]
struct ErrorEnvelope<'a> {
    error: ErrorBody<'a>,
}

#[derive(Debug, Serialize)]
struct ErrorBody<'a> {
    code: &'a str,
    detail: String,
}

/// What one eligible instrument resolved to before ordering.
struct Resolved {
    instrument_id: String,
    instrument: String,
    freshness: RowFreshness,
    latest_observed_at: Option<String>,
    age_seconds: Option<i64>,
    source_snapshot_id: Option<String>,
    /// `Ok` carries the signed return; `Err` carries why there is none.
    score: Result<i64, ExclusionReason>,
}

fn parse_field(
    field: impl FnOnce() -> String,
    text: &str,
) -> Result<CanonicalInstant, RankingInputError> {
    CanonicalInstant::parse(text).map_err(|error| RankingInputError::InvalidTimestamp {
        field: field(),
        error,
    })
}

/// Grades a computed input as current or merely delayed.
///
/// Measured from the observation instant rather than the artifact's reported age, which is whole
/// seconds: comparing a truncated age would treat everything inside the discarded fraction as
/// current, so an input 120.999 s old would pass a 120 s threshold.
fn grade_freshness(
    observed_at: CanonicalInstant,
    calculated_at: CanonicalInstant,
    thresholds: FreshnessThresholds,
) -> RowFreshness {
    let age_millis = i128::from(calculated_at.millis_since(observed_at));
    if age_millis <= i128::from(thresholds.fresh_max_age_seconds) * MILLIS_PER_SECOND {
        RowFreshness::Fresh
    } else {
        RowFreshness::Delayed
    }
}

/// Maps a return outcome onto the freshness the snapshot publishes and the reason there is no
/// score. Only [`ReturnOutcome::Computed`] yields a score.
fn resolve_outcome(outcome: ReturnOutcome) -> (RowFreshness, Result<i64, ExclusionReason>) {
    match outcome {
        ReturnOutcome::Computed { units } => (RowFreshness::Fresh, Ok(units)),
        ReturnOutcome::MarketClosed => (
            RowFreshness::MarketClosed,
            Err(ExclusionReason::MarketClosed),
        ),
        ReturnOutcome::MissingObservation { reason } => match reason {
            crate::returns::MissingReason::SourceUnavailable => (
                RowFreshness::Unavailable,
                Err(ExclusionReason::SourceUnavailable),
            ),
            crate::returns::MissingReason::NoObservations => (
                RowFreshness::Unavailable,
                Err(ExclusionReason::NoObservations),
            ),
            crate::returns::MissingReason::WindowGap => {
                (RowFreshness::Partial, Err(ExclusionReason::WindowGap))
            }
        },
        ReturnOutcome::StaleInput { .. } => {
            (RowFreshness::Stale, Err(ExclusionReason::StaleExcluded))
        }
        ReturnOutcome::InsufficientWindow { .. } => (
            RowFreshness::Partial,
            Err(ExclusionReason::InsufficientWindow),
        ),
        ReturnOutcome::InvalidPrice { .. } => (
            RowFreshness::Unavailable,
            Err(ExclusionReason::ImplausiblePrice),
        ),
        ReturnOutcome::Overflow => (
            RowFreshness::Unavailable,
            Err(ExclusionReason::Unpublishable),
        ),
    }
}

/// Resolves one eligible instrument.
///
/// Catalog intent, then catalog availability, then the licence, then the return. An instrument the
/// catalog excludes on purpose is not reported as a data problem, and an instrument whose licence
/// withholds processing is not reported as missing data either.
fn resolve(
    eligible: &EligibleInstrument,
    cell: Option<&ReturnCell>,
    calculated_at: CanonicalInstant,
    thresholds: FreshnessThresholds,
) -> Result<Resolved, RankingInputError> {
    let (latest_observed_at, age_seconds, observed_at) = match cell.and_then(|cell| {
        cell.latest_observation
            .as_ref()
            .map(|latest| (latest.observed_at.clone(), latest.age_seconds))
    }) {
        Some((observed_at_text, age_seconds)) => {
            let observed_at = parse_field(
                || format!("{}.latest_observation.observed_at", eligible.instrument_id),
                &observed_at_text,
            )?;
            if calculated_at.seconds_since(observed_at) != age_seconds {
                return Err(RankingInputError::InconsistentReturnsArtifact(
                    eligible.instrument_id.clone(),
                ));
            }
            (Some(observed_at_text), Some(age_seconds), Some(observed_at))
        }
        None => (None, None, None),
    };

    let mut resolved = Resolved {
        instrument_id: eligible.instrument_id.clone(),
        instrument: eligible.instrument.clone(),
        freshness: RowFreshness::Unavailable,
        latest_observed_at,
        age_seconds,
        source_snapshot_id: cell.map(|cell| cell.source_snapshot_id.clone()),
        score: Err(ExclusionReason::MissingReturn),
    };

    match eligible.availability {
        CatalogAvailability::IntentionallyExcluded => {
            resolved.score = Err(ExclusionReason::IntentionallyExcluded);
            return Ok(resolved);
        }
        CatalogAvailability::Unavailable => {
            resolved.score = Err(ExclusionReason::CatalogUnavailable);
            return Ok(resolved);
        }
        CatalogAvailability::Enabled => {}
    }
    if !eligible.licensing.permits_ranking() {
        resolved.score = Err(ExclusionReason::LicenseWithheld);
        return Ok(resolved);
    }

    let Some(cell) = cell else {
        return Ok(resolved);
    };
    if cell.instrument != eligible.instrument {
        return Err(RankingInputError::InstrumentSymbolMismatch(
            eligible.instrument_id.clone(),
        ));
    }

    let (freshness, score) = resolve_outcome(cell.outcome);
    resolved.freshness = freshness;
    resolved.score = score;
    // A computed return is graded against the thresholds; every other outcome already named its
    // own freshness and has no current observation to grade.
    if resolved.score.is_ok() {
        let Some(observed_at) = observed_at else {
            return Err(RankingInputError::InconsistentReturnsArtifact(
                eligible.instrument_id.clone(),
            ));
        };
        resolved.freshness = grade_freshness(observed_at, calculated_at, thresholds);
    }
    Ok(resolved)
}

fn score_of(basis: MaterialityBasis, return_units: i64) -> i64 {
    match basis {
        // `MAX_PUBLISHED_UNITS` keeps every return inside the publishable range, so the magnitude
        // of any return is representable and this cannot overflow.
        MaterialityBasis::AbsoluteReturn => return_units.abs(),
    }
}

fn validate(request: &RankingRequest) -> Result<CanonicalInstant, RankingInputError> {
    if request.schema_version != RANKING_SCHEMA_VERSION {
        return Err(RankingInputError::UnsupportedSchemaVersion(
            request.schema_version.clone(),
        ));
    }
    if request.algorithm_version != RANKING_ALGORITHM_VERSION {
        return Err(RankingInputError::UnsupportedAlgorithmVersion(
            request.algorithm_version.clone(),
        ));
    }
    if request.returns.schema_version != crate::returns::RETURNS_SCHEMA_VERSION {
        return Err(RankingInputError::UnsupportedReturnsArtifact(format!(
            "schema version {}",
            request.returns.schema_version
        )));
    }
    if request.returns.algorithm_version != crate::returns::RETURNS_ALGORITHM_VERSION {
        return Err(RankingInputError::UnsupportedReturnsArtifact(format!(
            "algorithm version {}",
            request.returns.algorithm_version
        )));
    }
    if !request.returns.timeframes.contains(&request.timeframe) {
        return Err(RankingInputError::TimeframeNotInReturns(request.timeframe));
    }
    let thresholds = request.freshness_thresholds;
    if thresholds.fresh_max_age_seconds <= 0
        || thresholds.fresh_max_age_seconds > thresholds.delayed_max_age_seconds
        || thresholds.delayed_max_age_seconds > MAX_PUBLISHED_UNITS
    {
        return Err(RankingInputError::InvalidFreshnessThresholds {
            fresh_max_age_seconds: thresholds.fresh_max_age_seconds,
            delayed_max_age_seconds: thresholds.delayed_max_age_seconds,
        });
    }
    if request.eligible.is_empty() {
        return Err(RankingInputError::NoEligibleInstruments);
    }
    let eligible_count = u32::try_from(request.eligible.len())
        .map_err(|_| RankingInputError::NoEligibleInstruments)?;
    // Zero would let a ranking that placed nothing still describe itself as covering the
    // universe, so at least one instrument must be required.
    if request.minimum_ranked == 0 || request.minimum_ranked > eligible_count {
        return Err(RankingInputError::InvalidMinimumRanked {
            minimum_ranked: request.minimum_ranked,
            eligible: eligible_count,
        });
    }
    for eligible in &request.eligible {
        if eligible.licensing.schema_version() != "1.0.0" {
            return Err(RankingInputError::UnsupportedLicensingSchemaVersion(
                eligible.licensing.schema_version().to_owned(),
            ));
        }
    }

    let calculated_at = parse_field(
        || "returns.calculated_at".to_owned(),
        &request.returns.calculated_at,
    )?;
    let ranked_at = parse_field(|| "ranked_at".to_owned(), &request.ranked_at)?;
    if ranked_at < calculated_at {
        return Err(RankingInputError::RankedBeforeReturns {
            ranked_at: request.ranked_at.clone(),
            calculated_at: request.returns.calculated_at.clone(),
        });
    }
    Ok(calculated_at)
}

/// Ranks the eligible universe from a versioned returns artifact.
///
/// Ranked rows come first in rank order, then excluded rows by canonical instrument code. Ordering
/// depends only on the request's content, never on the order it listed things.
///
/// # Errors
///
/// Returns a [`RankingInputError`] when the request or the artifact is not usable at all. A
/// well-formed request always succeeds; an instrument that cannot be ranked becomes an excluded row.
pub fn rank_movers(request: &RankingRequest) -> Result<RankingResponse, RankingInputError> {
    let calculated_at = validate(request)?;

    let mut cells: BTreeMap<&str, &ReturnCell> = BTreeMap::new();
    for cell in &request.returns.returns {
        if cell.timeframe == request.timeframe {
            cells.insert(cell.instrument_id.as_str(), cell);
        }
    }

    let mut eligible: Vec<&EligibleInstrument> = request.eligible.iter().collect();
    eligible.sort_by(|left, right| left.instrument_id.cmp(&right.instrument_id));
    if let Some(pair) = eligible
        .windows(2)
        .find(|pair| pair[0].instrument_id == pair[1].instrument_id)
    {
        return Err(RankingInputError::DuplicateEligibleInstrument(
            pair[0].instrument_id.clone(),
        ));
    }

    let mut resolved = Vec::with_capacity(eligible.len());
    for entry in eligible {
        resolved.push(resolve(
            entry,
            cells.get(entry.instrument_id.as_str()).copied(),
            calculated_at,
            request.freshness_thresholds,
        )?);
    }

    let rows = place(&resolved, request.materiality, request.timeframe);
    let ranked =
        u32::try_from(rows.iter().filter(|row| !row.is_excluded).count()).unwrap_or(u32::MAX);
    let eligible_count = u32::try_from(rows.len()).unwrap_or(u32::MAX);

    Ok(RankingResponse {
        schema_version: RANKING_SCHEMA_VERSION.to_owned(),
        algorithm_version: RANKING_ALGORITHM_VERSION.to_owned(),
        ranked_at: request.ranked_at.clone(),
        timeframe: request.timeframe,
        materiality: request.materiality,
        freshness_thresholds: request.freshness_thresholds,
        returns_algorithm_version: request.returns.algorithm_version.clone(),
        returns_calculated_at: request.returns.calculated_at.clone(),
        return_scale: request.returns.return_scale,
        coverage: coverage_of(ranked, eligible_count, request.minimum_ranked),
        rows,
    })
}

fn coverage_of(ranked: u32, eligible: u32, minimum: u32) -> Coverage {
    if ranked < minimum {
        Coverage::Insufficient {
            ranked,
            eligible,
            minimum,
        }
    } else if ranked == eligible {
        Coverage::Complete { ranked, eligible }
    } else {
        Coverage::Partial { ranked, eligible }
    }
}

/// Orders the scored instruments and emits every row.
///
/// Scored rows sort by descending materiality then ascending canonical instrument code, which is
/// the documented final tie-breaker. Each ranked row gets a distinct rank; a tie stays visible
/// through `tie_group_size` and a `TieBrokenByCode` flag rather than through repeated rank values.
fn place(
    resolved: &[Resolved],
    materiality: MaterialityBasis,
    timeframe: ReturnTimeframe,
) -> Vec<RankedRow> {
    // The return units travel with the score so a placed row never has to re-unwrap the result it
    // was already selected by.
    let mut scored: Vec<(&Resolved, i64, i64)> = resolved
        .iter()
        .filter_map(|entry| {
            entry
                .score
                .as_ref()
                .ok()
                .map(|units| (entry, score_of(materiality, *units), *units))
        })
        .collect();
    scored.sort_by(|left, right| {
        right
            .1
            .cmp(&left.1)
            .then_with(|| left.0.instrument_id.cmp(&right.0.instrument_id))
    });

    let mut group_sizes: BTreeMap<i64, u32> = BTreeMap::new();
    for (_, score, _) in &scored {
        *group_sizes.entry(*score).or_insert(0) += 1;
    }

    let row_of = |entry: &Resolved,
                  placement: Option<RankedPlacement>,
                  exclusion_reason: Option<ExclusionReason>,
                  uncertainty: Vec<UncertaintyFlag>| RankedRow {
        instrument_id: entry.instrument_id.clone(),
        instrument: entry.instrument.clone(),
        timeframe,
        freshness: entry.freshness,
        latest_observed_at: entry.latest_observed_at.clone(),
        age_seconds: entry.age_seconds,
        source_snapshot_id: entry.source_snapshot_id.clone(),
        is_excluded: placement.is_none(),
        placement,
        exclusion_reason,
        uncertainty,
    };

    let mut rows = Vec::with_capacity(resolved.len());
    for (index, (entry, score, return_units)) in scored.iter().enumerate() {
        let tie_group_size = group_sizes.get(score).copied().unwrap_or(1);
        let mut uncertainty = Vec::new();
        if entry.freshness == RowFreshness::Delayed {
            uncertainty.push(UncertaintyFlag::DelayedInput);
        }
        if tie_group_size > 1 {
            uncertainty.push(UncertaintyFlag::TieBrokenByCode);
        }
        rows.push(row_of(
            entry,
            Some(RankedPlacement {
                rank: u32::try_from(index + 1).unwrap_or(u32::MAX),
                score_units: *score,
                return_units: *return_units,
                tie_group_size,
            }),
            None,
            uncertainty,
        ));
    }

    for entry in resolved {
        if let Err(reason) = entry.score {
            rows.push(row_of(entry, None, Some(reason), Vec::new()));
        }
    }
    rows
}

/// Ranks from a serialized request and returns canonical JSON.
///
/// The bytes are the artifact: a caller that needs a content-addressed identity digests this
/// string. Hashing stays outside the crate so `market-core` keeps no cryptographic dependency, and
/// the canonical form matches the worker's own `canonicalJson`.
#[must_use]
pub fn rank_movers_json(request_json: &str) -> String {
    let request = match serde_json::from_str::<RankingRequest>(request_json) {
        Ok(request) => request,
        Err(error) => {
            return canonical_json(&ErrorEnvelope {
                error: ErrorBody {
                    code: RankingInputError::MalformedRequest(String::new()).code(),
                    detail: error.to_string(),
                },
            });
        }
    };
    match rank_movers(&request) {
        Ok(response) => canonical_json(&response),
        Err(error) => canonical_json(&ErrorEnvelope {
            error: ErrorBody {
                code: error.code(),
                detail: error.to_string(),
            },
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        CatalogAvailability, Coverage, EligibleInstrument, ExclusionReason, FreshnessThresholds,
        LicenseRestriction, LicensingState, MaterialityBasis, RANKING_ALGORITHM_VERSION,
        RANKING_SCHEMA_VERSION, RankingInputError, RankingRequest, RowFreshness, UncertaintyFlag,
        rank_movers, rank_movers_json,
    };
    use crate::returns::{
        InstrumentAvailability, InstrumentWindow, Observation, PriceBasis, PriceBounds,
        RETURNS_ALGORITHM_VERSION, RETURNS_SCHEMA_VERSION, ReturnTimeframe, ReturnsRequest,
        ReturnsResponse, compute_returns,
    };

    const CALCULATED_AT: &str = "2026-08-12T09:00:00.000Z";
    const RANKED_AT: &str = "2026-08-12T09:00:01.000Z";

    fn thresholds() -> FreshnessThresholds {
        FreshnessThresholds {
            fresh_max_age_seconds: 120,
            delayed_max_age_seconds: 900,
        }
    }

    fn fixture_licence() -> LicensingState {
        LicensingState::Fixture {
            schema_version: "1.0.0".to_owned(),
            fixture_id: "licensed-safe:synthetic-fx-v1".to_owned(),
        }
    }

    fn eligible(instrument_id: &str, instrument: &str) -> EligibleInstrument {
        EligibleInstrument {
            instrument_id: instrument_id.to_owned(),
            instrument: instrument.to_owned(),
            availability: CatalogAvailability::Enabled,
            licensing: fixture_licence(),
        }
    }

    struct TestWindow<'a> {
        instrument_id: &'a str,
        instrument: &'a str,
        observations: &'a [(&'a str, i64)],
    }

    /// Builds a real returns artifact so the ranking is exercised against the chain it consumes in
    /// production rather than a hand-written stand-in.
    fn artifact(windows: &[TestWindow<'_>], calculated_at: &str) -> ReturnsResponse {
        compute_returns(&ReturnsRequest {
            schema_version: RETURNS_SCHEMA_VERSION.to_owned(),
            algorithm_version: RETURNS_ALGORITHM_VERSION.to_owned(),
            calculated_at: calculated_at.to_owned(),
            price_scale: 5,
            return_scale: 4,
            stale_after_seconds: 900,
            price_bounds: PriceBounds {
                min_units: 1_000,
                max_units: 100_000_000,
            },
            timeframes: vec![ReturnTimeframe::FiveMinutes],
            instruments: windows
                .iter()
                .map(|window| InstrumentWindow {
                    instrument_id: window.instrument_id.to_owned(),
                    instrument: window.instrument.to_owned(),
                    source_snapshot_id: "fixture:licensed-safe:synthetic-fx-v1".to_owned(),
                    price_basis: PriceBasis::Mid,
                    availability: InstrumentAvailability::Available,
                    observations: window
                        .observations
                        .iter()
                        .map(|(observed_at, close_units)| Observation {
                            observed_at: (*observed_at).to_owned(),
                            close_units: *close_units,
                        })
                        .collect(),
                })
                .collect(),
        })
        .expect("the returns request is answerable")
    }

    fn request(eligible: Vec<EligibleInstrument>, returns: ReturnsResponse) -> RankingRequest {
        RankingRequest {
            schema_version: RANKING_SCHEMA_VERSION.to_owned(),
            algorithm_version: RANKING_ALGORITHM_VERSION.to_owned(),
            ranked_at: RANKED_AT.to_owned(),
            timeframe: ReturnTimeframe::FiveMinutes,
            materiality: MaterialityBasis::AbsoluteReturn,
            freshness_thresholds: thresholds(),
            minimum_ranked: 1,
            eligible,
            returns,
        }
    }

    /// A rise and a fall of the same size, so materiality ties and only the code separates them.
    fn two_movers() -> ReturnsResponse {
        artifact(
            &[
                TestWindow {
                    instrument_id: "fx:aud-cad",
                    instrument: "AUD/CAD",
                    observations: &[
                        ("2026-08-12T08:55:00.000Z", 100_000),
                        ("2026-08-12T09:00:00.000Z", 100_050),
                    ],
                },
                TestWindow {
                    instrument_id: "fx:aud-chf",
                    instrument: "AUD/CHF",
                    observations: &[
                        ("2026-08-12T08:55:00.000Z", 100_000),
                        ("2026-08-12T09:00:00.000Z", 99_950),
                    ],
                },
            ],
            CALCULATED_AT,
        )
    }

    #[test]
    fn an_equal_move_in_each_direction_ties_and_is_separated_by_instrument_code() {
        let response = rank_movers(&request(
            vec![
                eligible("fx:aud-chf", "AUD/CHF"),
                eligible("fx:aud-cad", "AUD/CAD"),
            ],
            two_movers(),
        ))
        .expect("request is answerable");

        let placed: Vec<_> = response
            .rows
            .iter()
            .map(|row| {
                let placement = row.placement.expect("both instruments are ranked");
                (
                    row.instrument_id.as_str(),
                    placement.rank,
                    placement.score_units,
                    placement.return_units,
                    placement.tie_group_size,
                )
            })
            .collect();

        // Absolute materiality makes the rise and the fall equal, so only the canonical code can
        // separate them, and it must do so ascending regardless of the order they were supplied in.
        assert_eq!(
            placed,
            vec![
                ("fx:aud-cad", 1, 500, 500, 2),
                ("fx:aud-chf", 2, 500, -500, 2)
            ]
        );
        for row in &response.rows {
            assert_eq!(row.uncertainty, vec![UncertaintyFlag::TieBrokenByCode]);
        }
        assert_eq!(
            response.coverage,
            Coverage::Complete {
                ranked: 2,
                eligible: 2
            }
        );
    }

    #[test]
    fn catalog_intent_and_licensing_are_answered_before_the_data() {
        let mut excluded = eligible("fx:aud-cad", "AUD/CAD");
        excluded.availability = CatalogAvailability::IntentionallyExcluded;
        let mut unavailable = eligible("fx:aud-chf", "AUD/CHF");
        unavailable.availability = CatalogAvailability::Unavailable;

        // Both instruments have a perfectly good computed return in the artifact, so anything other
        // than the catalog reason would mean the data spoke over the catalog.
        let response = rank_movers(&request(vec![excluded, unavailable], two_movers()))
            .expect("request is answerable");
        assert_eq!(
            response
                .rows
                .iter()
                .map(|row| (row.instrument_id.as_str(), row.exclusion_reason))
                .collect::<Vec<_>>(),
            vec![
                ("fx:aud-cad", Some(ExclusionReason::IntentionallyExcluded)),
                ("fx:aud-chf", Some(ExclusionReason::CatalogUnavailable)),
            ]
        );
        assert_eq!(
            response.coverage,
            Coverage::Insufficient {
                ranked: 0,
                eligible: 2,
                minimum: 1
            }
        );
    }

    #[test]
    fn only_processing_and_display_restrictions_withhold_a_score() {
        let restricted = |restrictions: Vec<LicenseRestriction>| {
            let mut entry = eligible("fx:aud-cad", "AUD/CAD");
            entry.licensing = LicensingState::Restricted {
                schema_version: "1.0.0".to_owned(),
                rights_reference_id: "rights:fx-preview:v1".to_owned(),
                restrictions,
            };
            entry
        };

        for withholding in [
            LicenseRestriction::ProcessingNotPermitted,
            LicenseRestriction::DisplayNotPermitted,
        ] {
            let response = rank_movers(&request(vec![restricted(vec![withholding])], two_movers()))
                .expect("request is answerable");
            assert_eq!(
                response.rows[0].exclusion_reason,
                Some(ExclusionReason::LicenseWithheld),
                "{withholding:?} must withhold a score"
            );
        }

        // Storage and redistribution constrain what happens to the result, not whether a score may
        // be derived, so withholding one here would hide a rankable instrument for the wrong reason.
        for permitted in [
            LicenseRestriction::StorageNotPermitted,
            LicenseRestriction::RedistributionNotPermitted,
        ] {
            let response = rank_movers(&request(vec![restricted(vec![permitted])], two_movers()))
                .expect("request is answerable");
            assert!(
                !response.rows[0].is_excluded,
                "{permitted:?} must not withhold a score"
            );
        }
    }

    #[test]
    fn an_eligible_instrument_the_artifact_never_covered_is_reported_missing() {
        // The artifact covers an instrument that is not eligible, and neither eligible instrument
        // appears in it: the eligible set is authoritative in both directions.
        let elsewhere = artifact(
            &[TestWindow {
                instrument_id: "fx:eur-usd",
                instrument: "EUR/USD",
                observations: &[
                    ("2026-08-12T08:55:00.000Z", 100_000),
                    ("2026-08-12T09:00:00.000Z", 100_050),
                ],
            }],
            CALCULATED_AT,
        );
        let response = rank_movers(&request(
            vec![
                eligible("fx:aud-cad", "AUD/CAD"),
                eligible("fx:gbp-usd", "GBP/USD"),
            ],
            elsewhere,
        ))
        .expect("request is answerable");
        assert_eq!(
            response.rows.len(),
            2,
            "only eligible instruments get a row"
        );

        for row in &response.rows {
            assert!(row.is_excluded, "an absent return cannot be ranked");
            assert_eq!(row.exclusion_reason, Some(ExclusionReason::MissingReturn));
            assert_eq!(row.freshness, RowFreshness::Unavailable);
            assert!(row.placement.is_none());
            assert!(row.uncertainty.is_empty());
        }
    }

    #[test]
    fn a_delayed_input_is_graded_from_its_instant_and_flagged() {
        // 120.999 s old against a 120 s threshold. Grading the artifact's truncated age would read
        // 120 and call this current.
        let delayed = artifact(
            &[TestWindow {
                instrument_id: "fx:aud-cad",
                instrument: "AUD/CAD",
                observations: &[
                    ("2026-08-12T08:52:59.001Z", 100_000),
                    ("2026-08-12T08:57:59.001Z", 100_050),
                ],
            }],
            "2026-08-12T09:00:00.000Z",
        );
        let response = rank_movers(&request(vec![eligible("fx:aud-cad", "AUD/CAD")], delayed))
            .expect("request is answerable");

        assert_eq!(response.rows[0].freshness, RowFreshness::Delayed);
        assert_eq!(response.rows[0].age_seconds, Some(120));
        assert_eq!(
            response.rows[0].uncertainty,
            vec![UncertaintyFlag::DelayedInput]
        );
        assert!(!response.rows[0].is_excluded, "delayed still ranks");
    }

    #[test]
    fn an_input_exactly_at_the_threshold_is_still_current() {
        let borderline = artifact(
            &[TestWindow {
                instrument_id: "fx:aud-cad",
                instrument: "AUD/CAD",
                observations: &[
                    ("2026-08-12T08:53:00.000Z", 100_000),
                    ("2026-08-12T08:58:00.000Z", 100_050),
                ],
            }],
            "2026-08-12T09:00:00.000Z",
        );
        let response = rank_movers(&request(
            vec![eligible("fx:aud-cad", "AUD/CAD")],
            borderline,
        ))
        .expect("request is answerable");
        assert_eq!(response.rows[0].freshness, RowFreshness::Fresh);
        assert!(response.rows[0].uncertainty.is_empty());
    }

    #[test]
    fn output_is_deterministic_and_independent_of_request_order() {
        let forward = rank_movers(&request(
            vec![
                eligible("fx:aud-cad", "AUD/CAD"),
                eligible("fx:aud-chf", "AUD/CHF"),
            ],
            two_movers(),
        ))
        .expect("request is answerable");
        let reversed = rank_movers(&request(
            vec![
                eligible("fx:aud-chf", "AUD/CHF"),
                eligible("fx:aud-cad", "AUD/CAD"),
            ],
            two_movers(),
        ))
        .expect("request is answerable");
        assert_eq!(forward, reversed);

        let serialized = serde_json::to_string(&request(
            vec![eligible("fx:aud-cad", "AUD/CAD")],
            two_movers(),
        ))
        .expect("request serializes");
        assert_eq!(rank_movers_json(&serialized), rank_movers_json(&serialized));
    }

    #[test]
    fn the_published_bytes_are_canonical_so_a_caller_can_address_them_by_content() {
        let serialized = serde_json::to_string(&request(
            vec![eligible("fx:aud-cad", "AUD/CAD")],
            two_movers(),
        ))
        .expect("request serializes");
        let output = rank_movers_json(&serialized);

        assert!(
            !output.contains(' ') && !output.contains('\n'),
            "the artifact must carry no incidental whitespace"
        );
        let parsed: serde_json::Value = serde_json::from_str(&output).expect("output is JSON");
        let keys: Vec<&String> = parsed
            .as_object()
            .expect("output is an object")
            .keys()
            .collect();
        let mut sorted = keys.clone();
        sorted.sort();
        assert_eq!(keys, sorted, "object keys must be in canonical order");
    }

    #[test]
    fn the_response_carries_the_provenance_of_the_artifact_it_ranked() {
        let response = rank_movers(&request(
            vec![eligible("fx:aud-cad", "AUD/CAD")],
            two_movers(),
        ))
        .expect("request is answerable");
        assert_eq!(
            response.returns_algorithm_version,
            RETURNS_ALGORITHM_VERSION
        );
        assert_eq!(response.returns_calculated_at, CALCULATED_AT);
        assert_eq!(response.return_scale, 4);
        assert_eq!(response.materiality, MaterialityBasis::AbsoluteReturn);
        assert_eq!(response.freshness_thresholds, thresholds());
        assert_eq!(
            response.rows[0].source_snapshot_id.as_deref(),
            Some("fixture:licensed-safe:synthetic-fx-v1")
        );
    }

    #[test]
    fn an_unanswerable_request_is_rejected_before_anything_is_ranked() {
        let base = || request(vec![eligible("fx:aud-cad", "AUD/CAD")], two_movers());

        let mut wrong_schema = base();
        wrong_schema.schema_version = "2.0.0".to_owned();
        assert_eq!(
            rank_movers(&wrong_schema),
            Err(RankingInputError::UnsupportedSchemaVersion(
                "2.0.0".to_owned()
            ))
        );

        let mut wrong_algorithm = base();
        wrong_algorithm.algorithm_version = "ranking-v2".to_owned();
        assert_eq!(
            rank_movers(&wrong_algorithm),
            Err(RankingInputError::UnsupportedAlgorithmVersion(
                "ranking-v2".to_owned()
            ))
        );

        let mut wrong_licence = base();
        wrong_licence.eligible[0].licensing = LicensingState::Fixture {
            schema_version: "2.0.0".to_owned(),
            fixture_id: "licensed-safe:synthetic-fx-v1".to_owned(),
        };
        assert_eq!(
            rank_movers(&wrong_licence),
            Err(RankingInputError::UnsupportedLicensingSchemaVersion(
                "2.0.0".to_owned()
            ))
        );

        let mut wrong_artifact = base();
        wrong_artifact.returns.algorithm_version = "returns-v2".to_owned();
        assert_eq!(
            rank_movers(&wrong_artifact).map(|_| ()),
            Err(RankingInputError::UnsupportedReturnsArtifact(
                "algorithm version returns-v2".to_owned()
            ))
        );

        let mut absent_timeframe = base();
        absent_timeframe.timeframe = ReturnTimeframe::OneDay;
        assert_eq!(
            rank_movers(&absent_timeframe),
            Err(RankingInputError::TimeframeNotInReturns(
                ReturnTimeframe::OneDay
            ))
        );

        let mut empty = base();
        empty.eligible.clear();
        assert_eq!(
            rank_movers(&empty),
            Err(RankingInputError::NoEligibleInstruments)
        );

        let mut duplicated = base();
        duplicated.eligible.push(eligible("fx:aud-cad", "AUD/CAD"));
        assert_eq!(
            rank_movers(&duplicated),
            Err(RankingInputError::DuplicateEligibleInstrument(
                "fx:aud-cad".to_owned()
            ))
        );

        let mut inverted = base();
        inverted.freshness_thresholds = FreshnessThresholds {
            fresh_max_age_seconds: 900,
            delayed_max_age_seconds: 120,
        };
        assert_eq!(
            rank_movers(&inverted),
            Err(RankingInputError::InvalidFreshnessThresholds {
                fresh_max_age_seconds: 900,
                delayed_max_age_seconds: 120
            })
        );

        let mut no_floor = base();
        no_floor.minimum_ranked = 0;
        assert_eq!(
            rank_movers(&no_floor),
            Err(RankingInputError::InvalidMinimumRanked {
                minimum_ranked: 0,
                eligible: 1
            }),
            "a ranking that may place nothing cannot claim to cover the universe"
        );

        let mut impossible = base();
        impossible.ranked_at = "2026-02-30T09:00:00.000Z".to_owned();
        assert_eq!(
            rank_movers(&impossible).map(|_| ()),
            Err(RankingInputError::InvalidTimestamp {
                field: "ranked_at".to_owned(),
                error: crate::instant::InstantError::OutOfRange,
            })
        );

        let mut early = base();
        early.ranked_at = "2026-08-12T08:59:59.000Z".to_owned();
        assert_eq!(
            rank_movers(&early),
            Err(RankingInputError::RankedBeforeReturns {
                ranked_at: "2026-08-12T08:59:59.000Z".to_owned(),
                calculated_at: CALCULATED_AT.to_owned(),
            })
        );
    }

    #[test]
    fn an_artifact_that_disagrees_with_itself_is_refused() {
        let mut tampered = request(vec![eligible("fx:aud-cad", "AUD/CAD")], two_movers());
        let latest = tampered.returns.returns[0]
            .latest_observation
            .as_mut()
            .expect("the window carries an observation");
        latest.age_seconds += 1;
        assert_eq!(
            rank_movers(&tampered),
            Err(RankingInputError::InconsistentReturnsArtifact(
                "fx:aud-cad".to_owned()
            )),
            "a reported age that disagrees with its instants means the artifact was edited"
        );

        let mut mismatched = request(vec![eligible("fx:aud-cad", "AUD/CAD")], two_movers());
        mismatched.returns.returns[0].instrument = "AUD/NZD".to_owned();
        assert_eq!(
            rank_movers(&mismatched),
            Err(RankingInputError::InstrumentSymbolMismatch(
                "fx:aud-cad".to_owned()
            ))
        );
    }
}
