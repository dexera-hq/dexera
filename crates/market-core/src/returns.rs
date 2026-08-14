//! Deterministic multi-timeframe FX returns over normalized scaled-integer observations.
//!
//! The calculation is a pure function of its request: no clock, no network, no storage. Identical
//! requests produce identical ordered output natively and in WASM, which is what makes a published
//! return replayable from its recorded inputs.
//!
//! Two kinds of failure are modelled separately, because they mean different things to a caller:
//!
//! * A [`ReturnsInputError`] means the request itself is not answerable — a wrong schema version,
//!   an impossible timestamp, observations that do not ascend. Nothing is computed.
//! * A [`ReturnOutcome`] other than [`ReturnOutcome::Computed`] means the request was well formed
//!   but this instrument and timeframe has no return, and says why. A missing return is never
//!   reported as zero.

use crate::decimal::MAX_SCALE;
use crate::instant::{CanonicalInstant, InstantError};
use serde::{Deserialize, Serialize};
use std::fmt;

pub const RETURNS_SCHEMA_VERSION: &str = "1.0.0";
pub const RETURNS_ALGORITHM_VERSION: &str = "returns-v1";

/// Returns are published as a percentage, so a value of `0.0496` means 0.0496 %.
pub const RETURN_UNIT: &str = "percent";

/// Half-away-from-zero keeps rounding symmetric across the sign, so the magnitude of a rise and of
/// an equal-sized fall round identically instead of biasing one direction of the mover ranking.
pub const ROUNDING_MODE: &str = "half_away_from_zero";

/// Below scale 2 percentages collapse to whole points and ties would decide the ranking; above
/// scale 8 the published digits claim precision no one-minute FX bar carries.
pub const MIN_RETURN_SCALE: u32 = 2;
pub const MAX_RETURN_SCALE: u32 = 8;

/// Largest magnitude any published integer may carry.
///
/// The response crosses the WASM boundary as JSON, where an integer is a double. Beyond 2^53 - 1 a
/// JSON parser silently returns a *different* number, so `i64` is not the publishable width — this
/// is. A result outside it is reported as [`ReturnOutcome::Overflow`] rather than published as a
/// value that would change on the way out.
pub const MAX_PUBLISHED_UNITS: i64 = 9_007_199_254_740_991;

const MILLIS_PER_SECOND: i128 = 1_000;

/// Supported timeframes, ordered ascending by duration. The declaration order is the output order,
/// so ranking never depends on the order a caller happened to request.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
pub enum ReturnTimeframe {
    #[serde(rename = "PT5M")]
    FiveMinutes,
    #[serde(rename = "PT15M")]
    FifteenMinutes,
    #[serde(rename = "PT1H")]
    OneHour,
    #[serde(rename = "PT4H")]
    FourHours,
    #[serde(rename = "P1D")]
    OneDay,
}

impl ReturnTimeframe {
    pub const ALL: [Self; 5] = [
        Self::FiveMinutes,
        Self::FifteenMinutes,
        Self::OneHour,
        Self::FourHours,
        Self::OneDay,
    ];

    /// Whole minutes spanned, matching the one-minute bar cadence the observations carry.
    #[must_use]
    pub const fn minutes(self) -> i64 {
        match self {
            Self::FiveMinutes => 5,
            Self::FifteenMinutes => 15,
            Self::OneHour => 60,
            Self::FourHours => 240,
            Self::OneDay => 1_440,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum InstrumentAvailability {
    Available,
    MarketClosed,
    Unavailable,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PriceBasis {
    Mid,
    Bid,
    Ask,
}

/// Why no observation was usable. Distinguishes a source that reported nothing from a window that
/// reported around the instant a timeframe needs.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MissingReason {
    /// The source declared the instrument unavailable for this batch.
    SourceUnavailable,
    /// The instrument is available but carries no observation at all.
    NoObservations,
    /// The window is long enough, but nothing was observed at the instant the base needs.
    WindowGap,
}

/// Which side of the return fell outside the caller's declared plausible price range.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum InvalidPriceReason {
    BaseOutOfBounds,
    LatestOutOfBounds,
}

/// One normalized close, already converted to a scaled integer at the request's `price_scale`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Observation {
    pub observed_at: String,
    pub close_units: i64,
}

/// The observation window for one instrument, plus the source state that produced it.
///
/// `availability` is carried rather than inferred: a closed market and a failed source both yield
/// no observations, and collapsing them would report a routine weekend as a data outage.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct InstrumentWindow {
    pub instrument_id: String,
    pub instrument: String,
    pub source_snapshot_id: String,
    pub price_basis: PriceBasis,
    pub availability: InstrumentAvailability,
    pub observations: Vec<Observation>,
}

/// The plausible price range, declared by the caller rather than assumed here.
///
/// `market-core` stays portable, so it does not own market policy. A base of one unit at scale 18
/// is arithmetically valid and would produce a return of order 10^11 %, which would top any mover
/// ranking built on it. Bounding the input is what keeps that out, and the bound belongs to the
/// layer that knows the instrument catalog.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PriceBounds {
    pub min_units: i64,
    pub max_units: i64,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ReturnsRequest {
    pub schema_version: String,
    pub algorithm_version: String,
    /// The calculation instant, supplied by the caller so a replay reproduces the same ages.
    pub calculated_at: String,
    pub price_scale: u32,
    pub return_scale: u32,
    /// Age past which the newest observation can no longer support a current return. Supplied by
    /// the caller from the instrument catalog's freshness policy.
    pub stale_after_seconds: i64,
    pub price_bounds: PriceBounds,
    pub timeframes: Vec<ReturnTimeframe>,
    pub instruments: Vec<InstrumentWindow>,
}

/// The outcome for one instrument and timeframe. Exactly one state, always explicit.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum ReturnOutcome {
    /// The return, in `RETURN_UNIT` at the response's `return_scale`.
    Computed {
        units: i64,
    },
    MarketClosed,
    MissingObservation {
        reason: MissingReason,
    },
    StaleInput {
        age_seconds: i64,
    },
    InsufficientWindow {
        required_minutes: i64,
        available_minutes: i64,
    },
    InvalidPrice {
        reason: InvalidPriceReason,
    },
    /// The exact result cannot be published without changing value, because its magnitude exceeds
    /// [`MAX_PUBLISHED_UNITS`]. Reachable only when the caller declares price bounds wide enough to
    /// admit such a ratio, which no plausible FX price range does.
    Overflow,
}

/// The newest observation a window carried, and how old it was at calculation time.
///
/// Held together rather than as two optional fields, because an age without the instant it was
/// measured from cannot be re-graded and an instant without an age is only half the provenance.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct LatestObservation {
    pub observed_at: String,
    /// Whole seconds to the request's `calculated_at`. Reported, never used to decide: a consumer
    /// grading a threshold must re-measure from `observed_at`, since this discards the fraction.
    pub age_seconds: i64,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ReturnCell {
    pub instrument_id: String,
    pub instrument: String,
    pub source_snapshot_id: String,
    pub price_basis: PriceBasis,
    pub timeframe: ReturnTimeframe,
    /// `None` when the window carried no observation at all. Downstream freshness grading needs
    /// this even for a computed return, which the outcome alone cannot supply.
    pub latest_observation: Option<LatestObservation>,
    pub outcome: ReturnOutcome,
}

/// The computed returns plus every input needed to replay them.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ReturnsResponse {
    pub schema_version: String,
    pub algorithm_version: String,
    pub calculated_at: String,
    pub price_scale: u32,
    pub return_scale: u32,
    pub return_unit: String,
    pub rounding: String,
    pub stale_after_seconds: i64,
    pub timeframes: Vec<ReturnTimeframe>,
    pub returns: Vec<ReturnCell>,
}

/// A request that cannot be answered at all. Distinct from a per-cell outcome.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ReturnsInputError {
    UnsupportedSchemaVersion(String),
    UnsupportedAlgorithmVersion(String),
    PriceScaleOutOfRange(u32),
    ReturnScaleOutOfRange(u32),
    InvalidStaleThreshold(i64),
    InvalidPriceBounds {
        min_units: i64,
        max_units: i64,
    },
    NoTimeframes,
    /// An empty universe. Refused rather than answered with an empty result, because the response
    /// contract declares at least one return and a caller with nothing to price has a bug upstream.
    NoInstruments,
    DuplicateTimeframe(ReturnTimeframe),
    DuplicateInstrument(String),
    InvalidTimestamp {
        field: String,
        error: InstantError,
    },
    ObservationsNotAscending {
        instrument_id: String,
    },
    ObservationAfterCalculation {
        instrument_id: String,
    },
    MalformedRequest(String),
}

impl ReturnsInputError {
    /// Stable machine-readable code. Callers branch on this, never on the detail text.
    #[must_use]
    pub const fn code(&self) -> &'static str {
        match self {
            Self::UnsupportedSchemaVersion(_) => "unsupported_schema_version",
            Self::UnsupportedAlgorithmVersion(_) => "unsupported_algorithm_version",
            Self::PriceScaleOutOfRange(_) => "price_scale_out_of_range",
            Self::ReturnScaleOutOfRange(_) => "return_scale_out_of_range",
            Self::InvalidStaleThreshold(_) => "invalid_stale_threshold",
            Self::InvalidPriceBounds { .. } => "invalid_price_bounds",
            Self::NoTimeframes => "no_timeframes",
            Self::NoInstruments => "no_instruments",
            Self::DuplicateTimeframe(_) => "duplicate_timeframe",
            Self::DuplicateInstrument(_) => "duplicate_instrument",
            Self::InvalidTimestamp { .. } => "invalid_timestamp",
            Self::ObservationsNotAscending { .. } => "observations_not_ascending",
            Self::ObservationAfterCalculation { .. } => "observation_after_calculation",
            Self::MalformedRequest(_) => "malformed_request",
        }
    }
}

impl fmt::Display for ReturnsInputError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnsupportedSchemaVersion(version) => {
                write!(formatter, "unsupported request schema version {version}")
            }
            Self::UnsupportedAlgorithmVersion(version) => {
                write!(formatter, "unsupported algorithm version {version}")
            }
            Self::PriceScaleOutOfRange(scale) => {
                write!(formatter, "price scale {scale} exceeds {MAX_SCALE}")
            }
            Self::ReturnScaleOutOfRange(scale) => write!(
                formatter,
                "return scale {scale} is outside {MIN_RETURN_SCALE}..={MAX_RETURN_SCALE}"
            ),
            Self::InvalidStaleThreshold(seconds) => write!(
                formatter,
                "stale threshold {seconds} must be positive and at most {MAX_PUBLISHED_UNITS}"
            ),
            Self::InvalidPriceBounds {
                min_units,
                max_units,
            } => write!(
                formatter,
                "price bounds {min_units}..={max_units} must satisfy 0 < min <= max"
            ),
            Self::NoTimeframes => formatter.write_str("at least one timeframe is required"),
            Self::NoInstruments => formatter.write_str("at least one instrument is required"),
            Self::DuplicateTimeframe(timeframe) => {
                write!(formatter, "timeframe {timeframe:?} is requested twice")
            }
            Self::DuplicateInstrument(instrument_id) => {
                write!(formatter, "instrument {instrument_id} appears twice")
            }
            Self::InvalidTimestamp { field, error } => {
                write!(formatter, "{field}: {error}")
            }
            Self::ObservationsNotAscending { instrument_id } => write!(
                formatter,
                "{instrument_id}: observations must strictly ascend by observed_at"
            ),
            Self::ObservationAfterCalculation { instrument_id } => write!(
                formatter,
                "{instrument_id}: observation is later than calculated_at"
            ),
            Self::MalformedRequest(detail) => write!(formatter, "malformed request: {detail}"),
        }
    }
}

impl std::error::Error for ReturnsInputError {}

#[derive(Debug, Serialize)]
struct ErrorEnvelope<'a> {
    error: ErrorBody<'a>,
}

#[derive(Debug, Serialize)]
struct ErrorBody<'a> {
    code: &'a str,
    detail: String,
}

/// One instrument's window with every timestamp already parsed and ordered.
struct ParsedWindow<'a> {
    window: &'a InstrumentWindow,
    observations: Vec<(CanonicalInstant, i64)>,
}

impl ParsedWindow<'_> {
    /// The newest observation, taken from the request's own text so the artifact republishes the
    /// instant it was given rather than a reformatting of it.
    fn latest_observation(&self, calculated_at: CanonicalInstant) -> Option<LatestObservation> {
        let (at, _) = self.observations.last()?;
        let observed_at = self.window.observations.last()?.observed_at.clone();
        Some(LatestObservation {
            observed_at,
            age_seconds: calculated_at.seconds_since(*at),
        })
    }
}

/// Exact percentage change at `return_scale`, rounded half away from zero.
///
/// Returns `None` when the exact result cannot be published without changing value, which the
/// caller reports as [`ReturnOutcome::Overflow`] rather than saturating or silently truncating.
fn percent_units(base_units: i64, latest_units: i64, return_scale: u32) -> Option<i64> {
    debug_assert!(base_units > 0, "callers reject a non-positive base first");
    let factor = 10_i128.checked_pow(return_scale)?;
    let delta = i128::from(latest_units) - i128::from(base_units);
    let numerator = delta.checked_mul(100)?.checked_mul(factor)?;
    let denominator = i128::from(base_units);

    let quotient = numerator / denominator;
    let remainder = numerator % denominator;
    // The denominator is positive, so the remainder carries the numerator's sign and rounding
    // away from zero means stepping in the direction the numerator already points.
    let rounded = if remainder.unsigned_abs() * 2 >= denominator.unsigned_abs() {
        if numerator.is_negative() {
            quotient.checked_sub(1)?
        } else {
            quotient.checked_add(1)?
        }
    } else {
        quotient
    };

    let publishable = i128::from(MAX_PUBLISHED_UNITS);
    if !(-publishable..=publishable).contains(&rounded) {
        return None;
    }
    i64::try_from(rounded).ok()
}

/// Parses a timestamp, naming the field only if it turns out to be unusable.
///
/// The name is built inside the error path because a full universe carries tens of thousands of
/// observations and none of them should pay for a message no one will read.
fn parse_field(
    field: impl FnOnce() -> String,
    text: &str,
) -> Result<CanonicalInstant, ReturnsInputError> {
    CanonicalInstant::parse(text).map_err(|error| ReturnsInputError::InvalidTimestamp {
        field: field(),
        error,
    })
}

fn parse_window(
    window: &InstrumentWindow,
    calculated_at: CanonicalInstant,
) -> Result<ParsedWindow<'_>, ReturnsInputError> {
    let mut observations = Vec::with_capacity(window.observations.len());
    for observation in &window.observations {
        let at = parse_field(
            || format!("{}.observed_at", window.instrument_id),
            &observation.observed_at,
        )?;
        if at > calculated_at {
            return Err(ReturnsInputError::ObservationAfterCalculation {
                instrument_id: window.instrument_id.clone(),
            });
        }
        if let Some((previous, _)) = observations.last()
            && at <= *previous
        {
            return Err(ReturnsInputError::ObservationsNotAscending {
                instrument_id: window.instrument_id.clone(),
            });
        }
        observations.push((at, observation.close_units));
    }
    Ok(ParsedWindow {
        window,
        observations,
    })
}

/// Resolves one instrument and timeframe.
///
/// The checks run in a fixed precedence: source state, then presence of observations, then their
/// age, then the span of the window, then the base instant, then price plausibility, then the
/// arithmetic. Each step answers a question the next step would otherwise answer wrongly — a
/// closed market is not an insufficient window, and a stale window is not a missing bar.
fn outcome_for(
    parsed: &ParsedWindow<'_>,
    timeframe: ReturnTimeframe,
    calculated_at: CanonicalInstant,
    stale_after_seconds: i64,
    bounds: PriceBounds,
    return_scale: u32,
) -> ReturnOutcome {
    match parsed.window.availability {
        InstrumentAvailability::MarketClosed => return ReturnOutcome::MarketClosed,
        InstrumentAvailability::Unavailable => {
            return ReturnOutcome::MissingObservation {
                reason: MissingReason::SourceUnavailable,
            };
        }
        InstrumentAvailability::Available => {}
    }

    let Some(&(latest_at, latest_units)) = parsed.observations.last() else {
        return ReturnOutcome::MissingObservation {
            reason: MissingReason::NoObservations,
        };
    };

    // Compared in milliseconds. Truncating to whole seconds first would treat everything inside the
    // discarded fraction as fresh, so an observation 900.999 s old would pass a 900 s threshold.
    // The reported age stays whole seconds, which is what the contract publishes.
    let age_millis = i128::from(calculated_at.millis_since(latest_at));
    if age_millis > i128::from(stale_after_seconds) * MILLIS_PER_SECOND {
        return ReturnOutcome::StaleInput {
            age_seconds: calculated_at.seconds_since(latest_at),
        };
    }

    let required_minutes = timeframe.minutes();
    let (earliest_at, _) = parsed.observations[0];
    let available_minutes = latest_at.minutes_since(earliest_at);
    if available_minutes < required_minutes {
        return ReturnOutcome::InsufficientWindow {
            required_minutes,
            available_minutes,
        };
    }

    let base_at = latest_at.minus_minutes(required_minutes);
    let Ok(index) = parsed
        .observations
        .binary_search_by(|(at, _)| at.cmp(&base_at))
    else {
        return ReturnOutcome::MissingObservation {
            reason: MissingReason::WindowGap,
        };
    };
    let (_, base_units) = parsed.observations[index];

    // `min_units` is validated positive, so a zero or negative base necessarily lands here and
    // needs no separate state of its own.
    if base_units < bounds.min_units || base_units > bounds.max_units {
        return ReturnOutcome::InvalidPrice {
            reason: InvalidPriceReason::BaseOutOfBounds,
        };
    }
    if latest_units < bounds.min_units || latest_units > bounds.max_units {
        return ReturnOutcome::InvalidPrice {
            reason: InvalidPriceReason::LatestOutOfBounds,
        };
    }

    match percent_units(base_units, latest_units, return_scale) {
        Some(units) => ReturnOutcome::Computed { units },
        None => ReturnOutcome::Overflow,
    }
}

fn validated_timeframes(
    request: &ReturnsRequest,
) -> Result<Vec<ReturnTimeframe>, ReturnsInputError> {
    if request.timeframes.is_empty() {
        return Err(ReturnsInputError::NoTimeframes);
    }
    let mut timeframes = request.timeframes.clone();
    timeframes.sort_unstable();
    if let Some(window) = timeframes.windows(2).find(|pair| pair[0] == pair[1]) {
        return Err(ReturnsInputError::DuplicateTimeframe(window[0]));
    }
    Ok(timeframes)
}

/// Computes returns for every requested instrument and timeframe.
///
/// Output is ordered by instrument id then by ascending timeframe, so the serialized bytes depend
/// only on the request's content and not on the order it listed things.
///
/// # Errors
///
/// Returns a [`ReturnsInputError`] when the request is not answerable at all. A well-formed
/// request always succeeds; per-cell problems are reported as outcomes instead.
pub fn compute_returns(request: &ReturnsRequest) -> Result<ReturnsResponse, ReturnsInputError> {
    if request.schema_version != RETURNS_SCHEMA_VERSION {
        return Err(ReturnsInputError::UnsupportedSchemaVersion(
            request.schema_version.clone(),
        ));
    }
    if request.algorithm_version != RETURNS_ALGORITHM_VERSION {
        return Err(ReturnsInputError::UnsupportedAlgorithmVersion(
            request.algorithm_version.clone(),
        ));
    }
    if request.price_scale > MAX_SCALE {
        return Err(ReturnsInputError::PriceScaleOutOfRange(request.price_scale));
    }
    if !(MIN_RETURN_SCALE..=MAX_RETURN_SCALE).contains(&request.return_scale) {
        return Err(ReturnsInputError::ReturnScaleOutOfRange(
            request.return_scale,
        ));
    }
    // The threshold is echoed back in the response, so it is held to the same publishable width as
    // any other integer that has to survive the JSON boundary intact.
    if request.stale_after_seconds <= 0 || request.stale_after_seconds > MAX_PUBLISHED_UNITS {
        return Err(ReturnsInputError::InvalidStaleThreshold(
            request.stale_after_seconds,
        ));
    }
    if request.instruments.is_empty() {
        return Err(ReturnsInputError::NoInstruments);
    }
    if request.price_bounds.min_units <= 0
        || request.price_bounds.min_units > request.price_bounds.max_units
    {
        return Err(ReturnsInputError::InvalidPriceBounds {
            min_units: request.price_bounds.min_units,
            max_units: request.price_bounds.max_units,
        });
    }

    let timeframes = validated_timeframes(request)?;
    let calculated_at = parse_field(|| "calculated_at".to_owned(), &request.calculated_at)?;

    let mut windows = Vec::with_capacity(request.instruments.len());
    for window in &request.instruments {
        windows.push(parse_window(window, calculated_at)?);
    }
    windows.sort_by(|left, right| left.window.instrument_id.cmp(&right.window.instrument_id));
    if let Some(pair) = windows
        .windows(2)
        .find(|pair| pair[0].window.instrument_id == pair[1].window.instrument_id)
    {
        return Err(ReturnsInputError::DuplicateInstrument(
            pair[0].window.instrument_id.clone(),
        ));
    }

    let mut returns = Vec::with_capacity(windows.len() * timeframes.len());
    for parsed in &windows {
        for &timeframe in &timeframes {
            returns.push(ReturnCell {
                instrument_id: parsed.window.instrument_id.clone(),
                instrument: parsed.window.instrument.clone(),
                source_snapshot_id: parsed.window.source_snapshot_id.clone(),
                price_basis: parsed.window.price_basis,
                timeframe,
                latest_observation: parsed.latest_observation(calculated_at),
                outcome: outcome_for(
                    parsed,
                    timeframe,
                    calculated_at,
                    request.stale_after_seconds,
                    request.price_bounds,
                    request.return_scale,
                ),
            });
        }
    }

    Ok(ReturnsResponse {
        schema_version: RETURNS_SCHEMA_VERSION.to_owned(),
        algorithm_version: RETURNS_ALGORITHM_VERSION.to_owned(),
        calculated_at: request.calculated_at.clone(),
        price_scale: request.price_scale,
        return_scale: request.return_scale,
        return_unit: RETURN_UNIT.to_owned(),
        rounding: ROUNDING_MODE.to_owned(),
        stale_after_seconds: request.stale_after_seconds,
        timeframes,
        returns,
    })
}

/// Serializes a value with object keys in sorted order.
///
/// The response is compared and transported as bytes, so it must not depend on struct field order
/// or on the host's map iteration. Routing through `serde_json::Value`, whose object is a sorted
/// map, gives one canonical form for both the native and the WASM target.
///
/// # Panics
///
/// Panics only if a crate-owned type fails to serialize, which no input can cause.
pub(crate) fn canonical_json<T: Serialize>(value: &T) -> String {
    let value = serde_json::to_value(value).expect("crate-owned types must serialize");
    serde_json::to_string(&value).expect("a JSON value must serialize")
}

/// Computes returns from a serialized request and returns canonical JSON.
///
/// On failure the result is `{"error":{"code":...,"detail":...}}` with a stable code, so a caller
/// never has to distinguish a transport failure from a rejected request by parsing prose.
#[must_use]
pub fn compute_returns_json(request_json: &str) -> String {
    let request = match serde_json::from_str::<ReturnsRequest>(request_json) {
        Ok(request) => request,
        Err(error) => {
            return canonical_json(&ErrorEnvelope {
                error: ErrorBody {
                    code: ReturnsInputError::MalformedRequest(String::new()).code(),
                    detail: error.to_string(),
                },
            });
        }
    };
    match compute_returns(&request) {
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
        InstrumentAvailability, InstrumentWindow, InvalidPriceReason, MAX_PUBLISHED_UNITS,
        MissingReason, Observation, PriceBasis, PriceBounds, RETURNS_ALGORITHM_VERSION,
        RETURNS_SCHEMA_VERSION, ReturnOutcome, ReturnTimeframe, ReturnsInputError, ReturnsRequest,
        compute_returns, compute_returns_json, percent_units,
    };

    const CALCULATED_AT: &str = "2026-08-12T09:00:00.000Z";
    const STALE_AFTER_SECONDS: i64 = 900;
    const PRICE_SCALE: u32 = 5;
    const RETURN_SCALE: u32 = 4;

    fn bounds() -> PriceBounds {
        PriceBounds {
            min_units: 1_000,
            max_units: 100_000_000,
        }
    }

    fn window(
        instrument_id: &str,
        instrument: &str,
        availability: InstrumentAvailability,
        observations: &[(&str, i64)],
    ) -> InstrumentWindow {
        InstrumentWindow {
            instrument_id: instrument_id.to_owned(),
            instrument: instrument.to_owned(),
            source_snapshot_id: "fixture:licensed-safe:synthetic-fx-v1".to_owned(),
            price_basis: PriceBasis::Mid,
            availability,
            observations: observations
                .iter()
                .map(|(observed_at, close_units)| Observation {
                    observed_at: (*observed_at).to_owned(),
                    close_units: *close_units,
                })
                .collect(),
        }
    }

    fn request(
        timeframes: &[ReturnTimeframe],
        instruments: Vec<InstrumentWindow>,
    ) -> ReturnsRequest {
        ReturnsRequest {
            schema_version: RETURNS_SCHEMA_VERSION.to_owned(),
            algorithm_version: RETURNS_ALGORITHM_VERSION.to_owned(),
            calculated_at: CALCULATED_AT.to_owned(),
            price_scale: PRICE_SCALE,
            return_scale: RETURN_SCALE,
            stale_after_seconds: STALE_AFTER_SECONDS,
            price_bounds: bounds(),
            timeframes: timeframes.to_vec(),
            instruments,
        }
    }

    fn only_outcome(request: &ReturnsRequest) -> ReturnOutcome {
        let response = compute_returns(request).expect("request is answerable");
        assert_eq!(response.returns.len(), 1, "expected a single cell");
        response.returns[0].outcome
    }

    #[test]
    fn percentage_change_is_exact_and_symmetric_across_the_sign() {
        // 1.16842 -> 1.16900 is +0.049640... %, which rounds down at scale four.
        assert_eq!(percent_units(116_842, 116_900, 4), Some(496));
        assert_eq!(percent_units(116_900, 116_842, 4), Some(-496));
        assert_eq!(percent_units(116_842, 116_842, 4), Some(0));
    }

    #[test]
    fn rounding_moves_away_from_zero_at_the_exact_half() {
        // A base of 20_000 puts a one-unit delta at exactly 0.005 %, the midpoint at scale two, so
        // the published value must step to 0.01 in whichever direction the delta points.
        assert_eq!(percent_units(20_000, 20_001, 2), Some(1));
        assert_eq!(percent_units(20_000, 19_999, 2), Some(-1));
        // One unit of base past the midpoint stays put in both directions.
        assert_eq!(percent_units(20_001, 20_002, 2), Some(0));
        assert_eq!(percent_units(20_001, 20_000, 2), Some(0));
    }

    #[test]
    fn an_exact_result_beyond_the_published_width_overflows_rather_than_saturating() {
        assert_eq!(percent_units(1, i64::MAX, 8), None);
        assert_eq!(percent_units(1, 1, 8), Some(0));
    }

    #[test]
    fn a_result_that_would_change_value_in_json_is_not_published() {
        // This fits `i64` but not a JSON double: a parser reads 90071993333333330 instead of
        // 90071993333333333, so publishing it would hand the caller a different number.
        assert_eq!(percent_units(3, 27_021_601, 8), None);

        // At a base of 100 and scale zero the result is exactly `latest - 100`, which puts the
        // boundary itself and the step past it one unit apart. Both still fit `i64`, so this pins
        // the publishable limit rather than the machine one, in both directions.
        assert_eq!(
            percent_units(100, MAX_PUBLISHED_UNITS + 100, 0),
            Some(MAX_PUBLISHED_UNITS)
        );
        assert_eq!(percent_units(100, MAX_PUBLISHED_UNITS + 101, 0), None);
        assert_eq!(
            percent_units(100, 100 - MAX_PUBLISHED_UNITS, 0),
            Some(-MAX_PUBLISHED_UNITS)
        );
        assert_eq!(percent_units(100, 99 - MAX_PUBLISHED_UNITS, 0), None);
    }

    /// Deterministic sweep over pseudo-random windows. Seeded rather than sampled so a failure is
    /// reproducible from the committed seed alone.
    #[test]
    fn swept_windows_hold_the_arithmetic_invariants() {
        let mut state = 0x2545_f491_4f6c_dd1d_u64;
        let mut next = move || {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            state >> 11
        };

        for _ in 0..20_000 {
            let base = i64::try_from(next() % 99_999_000 + 1_000).expect("in-range base");
            let delta = i64::try_from(next() % 200_000).expect("in-range delta");
            let scale = u32::try_from(next() % 7 + 2).expect("in-range scale");

            let up = percent_units(base, base + delta, scale).expect("bounded input fits");
            let down = percent_units(base, base - delta, scale).expect("bounded input fits");

            assert_eq!(up, -down, "base {base} delta {delta} scale {scale}");
            assert!(up >= 0, "a rise can never publish a negative return");

            // Raising the scale by one must agree with the coarser value to within the rounding
            // error the extra digit can introduce, never more.
            let finer = percent_units(base, base + delta, scale + 1).expect("bounded input fits");
            assert!(
                (finer - up * 10).abs() <= 5,
                "scale {scale} disagreed: {finer} vs {up}"
            );
        }
    }

    #[test]
    fn a_full_window_computes_every_requested_timeframe() {
        let response = compute_returns(&request(
            &[
                ReturnTimeframe::FifteenMinutes,
                ReturnTimeframe::FiveMinutes,
            ],
            vec![window(
                "fx:eur-usd",
                "EUR/USD",
                InstrumentAvailability::Available,
                &[
                    ("2026-08-12T08:45:00.000Z", 116_800),
                    ("2026-08-12T08:55:00.000Z", 116_842),
                    ("2026-08-12T09:00:00.000Z", 116_900),
                ],
            )],
        ))
        .expect("request is answerable");

        assert_eq!(
            response
                .returns
                .iter()
                .map(|cell| (cell.timeframe, cell.outcome))
                .collect::<Vec<_>>(),
            vec![
                (
                    ReturnTimeframe::FiveMinutes,
                    ReturnOutcome::Computed { units: 496 }
                ),
                (
                    ReturnTimeframe::FifteenMinutes,
                    ReturnOutcome::Computed { units: 856 }
                ),
            ]
        );
    }

    #[test]
    fn every_supported_timeframe_spans_its_declared_number_of_minutes() {
        assert_eq!(
            ReturnTimeframe::ALL.map(ReturnTimeframe::minutes),
            [5, 15, 60, 240, 1_440]
        );
        assert!(
            ReturnTimeframe::ALL
                .windows(2)
                .all(|pair| pair[0].minutes() < pair[1].minutes()),
            "declaration order must ascend by duration, since it is the output order"
        );
    }

    #[test]
    fn the_longest_timeframes_reach_back_across_hours_and_a_day() {
        // The one-hour, four-hour and daily bases sit far enough back that an off-by-one in the
        // calendar arithmetic would land on a different observation instead of the intended one.
        let response = compute_returns(&request(
            &[
                ReturnTimeframe::OneDay,
                ReturnTimeframe::FourHours,
                ReturnTimeframe::OneHour,
            ],
            vec![window(
                "fx:eur-usd",
                "EUR/USD",
                InstrumentAvailability::Available,
                &[
                    ("2026-08-11T09:00:00.000Z", 116_000),
                    ("2026-08-12T05:00:00.000Z", 116_400),
                    ("2026-08-12T08:00:00.000Z", 116_800),
                    ("2026-08-12T09:00:00.000Z", 116_900),
                ],
            )],
        ))
        .expect("request is answerable");

        assert_eq!(
            response
                .returns
                .iter()
                .map(|cell| (cell.timeframe, cell.outcome))
                .collect::<Vec<_>>(),
            vec![
                (
                    ReturnTimeframe::OneHour,
                    ReturnOutcome::Computed { units: 856 }
                ),
                (
                    ReturnTimeframe::FourHours,
                    ReturnOutcome::Computed { units: 4_296 }
                ),
                (
                    ReturnTimeframe::OneDay,
                    ReturnOutcome::Computed { units: 7_759 }
                ),
            ]
        );
    }

    #[test]
    fn every_cell_carries_the_observation_a_consumer_needs_to_grade_freshness() {
        let response = compute_returns(&request(
            &[ReturnTimeframe::FiveMinutes],
            vec![
                window(
                    "fx:eur-usd",
                    "EUR/USD",
                    InstrumentAvailability::Available,
                    &[
                        ("2026-08-12T08:55:00.000Z", 116_842),
                        ("2026-08-12T08:59:30.000Z", 116_900),
                    ],
                ),
                window(
                    "fx:gbp-usd",
                    "GBP/USD",
                    InstrumentAvailability::MarketClosed,
                    &[],
                ),
            ],
        ))
        .expect("request is answerable");

        // A computed cell must expose it too: the outcome alone cannot tell a consumer whether the
        // input was fresh or merely delayed, which is a distinction this crate does not make.
        let latest = response.returns[0]
            .latest_observation
            .as_ref()
            .expect("an available window exposes its newest observation");
        assert_eq!(latest.observed_at, "2026-08-12T08:59:30.000Z");
        assert_eq!(latest.age_seconds, 30);

        assert!(
            response.returns[1].latest_observation.is_none(),
            "a window with no observations has no newest one to expose"
        );
    }

    #[test]
    fn a_closed_market_is_not_reported_as_missing_data() {
        assert_eq!(
            only_outcome(&request(
                &[ReturnTimeframe::FiveMinutes],
                vec![window(
                    "fx:gbp-usd",
                    "GBP/USD",
                    InstrumentAvailability::MarketClosed,
                    &[],
                )],
            )),
            ReturnOutcome::MarketClosed
        );
    }

    #[test]
    fn an_unavailable_source_is_distinguished_from_an_empty_window() {
        assert_eq!(
            only_outcome(&request(
                &[ReturnTimeframe::FiveMinutes],
                vec![window(
                    "fx:eur-gbp",
                    "EUR/GBP",
                    InstrumentAvailability::Unavailable,
                    &[],
                )],
            )),
            ReturnOutcome::MissingObservation {
                reason: MissingReason::SourceUnavailable
            }
        );
        assert_eq!(
            only_outcome(&request(
                &[ReturnTimeframe::FiveMinutes],
                vec![window(
                    "fx:aud-usd",
                    "AUD/USD",
                    InstrumentAvailability::Available,
                    &[],
                )],
            )),
            ReturnOutcome::MissingObservation {
                reason: MissingReason::NoObservations
            }
        );
    }

    #[test]
    fn an_age_a_fraction_past_the_threshold_is_stale() {
        let mut fractional = request(
            &[ReturnTimeframe::FiveMinutes],
            vec![window(
                "fx:eur-usd",
                "EUR/USD",
                InstrumentAvailability::Available,
                &[
                    ("2026-08-12T08:40:00.000Z", 116_800),
                    ("2026-08-12T08:45:00.000Z", 116_842),
                ],
            )],
        );
        // 900.999 s old against a 900 s threshold. Grading on whole seconds would call this fresh
        // and publish a return from it; the worker's freshness grading already calls it stale.
        fractional.calculated_at = "2026-08-12T09:00:00.999Z".to_owned();
        assert_eq!(
            only_outcome(&fractional),
            ReturnOutcome::StaleInput { age_seconds: 900 }
        );

        // Exactly at the threshold is still usable, and the reported age stays whole seconds.
        fractional.calculated_at = "2026-08-12T09:00:00.000Z".to_owned();
        assert_eq!(
            only_outcome(&fractional),
            ReturnOutcome::Computed { units: 360 }
        );
    }

    #[test]
    fn an_empty_universe_is_refused_rather_than_answered_with_nothing() {
        let mut empty = request(&[ReturnTimeframe::FiveMinutes], Vec::new());
        assert_eq!(
            compute_returns(&empty),
            Err(ReturnsInputError::NoInstruments),
            "an empty result would violate the response contract"
        );

        empty.instruments = vec![window(
            "fx:eur-usd",
            "EUR/USD",
            InstrumentAvailability::MarketClosed,
            &[],
        )];
        assert!(compute_returns(&empty).is_ok());
    }

    #[test]
    fn a_stale_threshold_that_cannot_survive_json_is_refused() {
        let mut unpublishable = request(
            &[ReturnTimeframe::FiveMinutes],
            vec![window(
                "fx:eur-usd",
                "EUR/USD",
                InstrumentAvailability::MarketClosed,
                &[],
            )],
        );
        unpublishable.stale_after_seconds = MAX_PUBLISHED_UNITS + 1;
        assert_eq!(
            compute_returns(&unpublishable),
            Err(ReturnsInputError::InvalidStaleThreshold(
                MAX_PUBLISHED_UNITS + 1
            )),
            "the response echoes this field, so it must publish without changing value"
        );

        unpublishable.stale_after_seconds = MAX_PUBLISHED_UNITS;
        assert!(compute_returns(&unpublishable).is_ok());
    }

    #[test]
    fn staleness_is_graded_before_the_window_is_measured() {
        // The window is also too short for the timeframe, but reporting an insufficient window
        // would hide that the whole instrument is out of date.
        assert_eq!(
            only_outcome(&request(
                &[ReturnTimeframe::OneHour],
                vec![window(
                    "fx:usd-jpy",
                    "USD/JPY",
                    InstrumentAvailability::Available,
                    &[
                        ("2026-08-12T08:39:00.000Z", 15_012_300),
                        ("2026-08-12T08:40:00.000Z", 15_014_500),
                    ],
                )],
            )),
            ReturnOutcome::StaleInput { age_seconds: 1_200 }
        );
    }

    #[test]
    fn a_short_window_is_distinguished_from_a_gap_inside_a_long_one() {
        assert_eq!(
            only_outcome(&request(
                &[ReturnTimeframe::FiveMinutes],
                vec![window(
                    "fx:nzd-usd",
                    "NZD/USD",
                    InstrumentAvailability::Available,
                    &[
                        ("2026-08-12T08:57:00.000Z", 60_100),
                        ("2026-08-12T09:00:00.000Z", 60_150),
                    ],
                )],
            )),
            ReturnOutcome::InsufficientWindow {
                required_minutes: 5,
                available_minutes: 3
            }
        );
        assert_eq!(
            only_outcome(&request(
                &[ReturnTimeframe::FiveMinutes],
                vec![window(
                    "fx:usd-cad",
                    "USD/CAD",
                    InstrumentAvailability::Available,
                    &[
                        ("2026-08-12T08:45:00.000Z", 138_200),
                        ("2026-08-12T08:50:00.000Z", 138_250),
                        ("2026-08-12T09:00:00.000Z", 138_300),
                    ],
                )],
            )),
            ReturnOutcome::MissingObservation {
                reason: MissingReason::WindowGap
            }
        );
    }

    #[test]
    fn a_price_outside_the_declared_bounds_never_produces_a_return() {
        let base_out = only_outcome(&request(
            &[ReturnTimeframe::FiveMinutes],
            vec![window(
                "fx:cad-chf",
                "CAD/CHF",
                InstrumentAvailability::Available,
                &[
                    ("2026-08-12T08:55:00.000Z", 0),
                    ("2026-08-12T09:00:00.000Z", 65_400),
                ],
            )],
        ));
        assert_eq!(
            base_out,
            ReturnOutcome::InvalidPrice {
                reason: InvalidPriceReason::BaseOutOfBounds
            },
            "a zero base is rejected as out of bounds, never divided by"
        );

        assert_eq!(
            only_outcome(&request(
                &[ReturnTimeframe::FiveMinutes],
                vec![window(
                    "fx:cad-chf",
                    "CAD/CHF",
                    InstrumentAvailability::Available,
                    &[
                        ("2026-08-12T08:55:00.000Z", 65_300),
                        ("2026-08-12T09:00:00.000Z", 900_000_000),
                    ],
                )],
            )),
            ReturnOutcome::InvalidPrice {
                reason: InvalidPriceReason::LatestOutOfBounds
            }
        );
    }

    #[test]
    fn wide_bounds_make_overflow_reachable_instead_of_wrong() {
        let mut wide = request(
            &[ReturnTimeframe::FiveMinutes],
            vec![window(
                "fx:eur-usd",
                "EUR/USD",
                InstrumentAvailability::Available,
                &[
                    ("2026-08-12T08:55:00.000Z", 1),
                    ("2026-08-12T09:00:00.000Z", i64::MAX),
                ],
            )],
        );
        wide.price_bounds = PriceBounds {
            min_units: 1,
            max_units: i64::MAX,
        };
        wide.return_scale = 8;
        assert_eq!(only_outcome(&wide), ReturnOutcome::Overflow);
    }

    #[test]
    fn output_order_is_independent_of_request_order() {
        let forward = compute_returns(&request(
            &[ReturnTimeframe::FiveMinutes, ReturnTimeframe::OneHour],
            vec![
                window(
                    "fx:aud-usd",
                    "AUD/USD",
                    InstrumentAvailability::MarketClosed,
                    &[],
                ),
                window(
                    "fx:usd-jpy",
                    "USD/JPY",
                    InstrumentAvailability::MarketClosed,
                    &[],
                ),
            ],
        ))
        .expect("request is answerable");
        let reversed = compute_returns(&request(
            &[ReturnTimeframe::OneHour, ReturnTimeframe::FiveMinutes],
            vec![
                window(
                    "fx:usd-jpy",
                    "USD/JPY",
                    InstrumentAvailability::MarketClosed,
                    &[],
                ),
                window(
                    "fx:aud-usd",
                    "AUD/USD",
                    InstrumentAvailability::MarketClosed,
                    &[],
                ),
            ],
        ))
        .expect("request is answerable");

        assert_eq!(forward, reversed);
        assert_eq!(
            forward
                .returns
                .iter()
                .map(|cell| (cell.instrument_id.as_str(), cell.timeframe))
                .collect::<Vec<_>>(),
            vec![
                ("fx:aud-usd", ReturnTimeframe::FiveMinutes),
                ("fx:aud-usd", ReturnTimeframe::OneHour),
                ("fx:usd-jpy", ReturnTimeframe::FiveMinutes),
                ("fx:usd-jpy", ReturnTimeframe::OneHour),
            ]
        );
    }

    #[test]
    fn the_response_carries_everything_needed_to_replay_it() {
        let response = compute_returns(&request(
            &[ReturnTimeframe::FiveMinutes],
            vec![window(
                "fx:eur-usd",
                "EUR/USD",
                InstrumentAvailability::Available,
                &[
                    ("2026-08-12T08:55:00.000Z", 116_842),
                    ("2026-08-12T09:00:00.000Z", 116_900),
                ],
            )],
        ))
        .expect("request is answerable");

        assert_eq!(response.schema_version, RETURNS_SCHEMA_VERSION);
        assert_eq!(response.algorithm_version, RETURNS_ALGORITHM_VERSION);
        assert_eq!(response.calculated_at, CALCULATED_AT);
        assert_eq!(response.price_scale, PRICE_SCALE);
        assert_eq!(response.return_scale, RETURN_SCALE);
        assert_eq!(response.return_unit, "percent");
        assert_eq!(response.rounding, "half_away_from_zero");
        assert_eq!(response.stale_after_seconds, STALE_AFTER_SECONDS);
        assert_eq!(response.timeframes, vec![ReturnTimeframe::FiveMinutes]);
        assert_eq!(
            response.returns[0].source_snapshot_id,
            "fixture:licensed-safe:synthetic-fx-v1"
        );
        assert_eq!(response.returns[0].price_basis, PriceBasis::Mid);
    }

    #[test]
    fn an_unanswerable_request_is_rejected_before_anything_is_computed() {
        let closed = || {
            vec![window(
                "fx:eur-usd",
                "EUR/USD",
                InstrumentAvailability::MarketClosed,
                &[],
            )]
        };

        let mut wrong_schema = request(&[ReturnTimeframe::FiveMinutes], closed());
        wrong_schema.schema_version = "2.0.0".to_owned();
        assert_eq!(
            compute_returns(&wrong_schema),
            Err(ReturnsInputError::UnsupportedSchemaVersion(
                "2.0.0".to_owned()
            ))
        );

        let mut wrong_algorithm = request(&[ReturnTimeframe::FiveMinutes], closed());
        wrong_algorithm.algorithm_version = "returns-v2".to_owned();
        assert_eq!(
            compute_returns(&wrong_algorithm),
            Err(ReturnsInputError::UnsupportedAlgorithmVersion(
                "returns-v2".to_owned()
            ))
        );

        let mut wide_price_scale = request(&[ReturnTimeframe::FiveMinutes], closed());
        wide_price_scale.price_scale = 19;
        assert_eq!(
            compute_returns(&wide_price_scale),
            Err(ReturnsInputError::PriceScaleOutOfRange(19))
        );

        let mut coarse_return_scale = request(&[ReturnTimeframe::FiveMinutes], closed());
        coarse_return_scale.return_scale = 1;
        assert_eq!(
            compute_returns(&coarse_return_scale),
            Err(ReturnsInputError::ReturnScaleOutOfRange(1))
        );

        let mut no_threshold = request(&[ReturnTimeframe::FiveMinutes], closed());
        no_threshold.stale_after_seconds = 0;
        assert_eq!(
            compute_returns(&no_threshold),
            Err(ReturnsInputError::InvalidStaleThreshold(0))
        );

        let mut bad_bounds = request(&[ReturnTimeframe::FiveMinutes], closed());
        bad_bounds.price_bounds = PriceBounds {
            min_units: 0,
            max_units: 10,
        };
        assert_eq!(
            compute_returns(&bad_bounds),
            Err(ReturnsInputError::InvalidPriceBounds {
                min_units: 0,
                max_units: 10
            })
        );

        assert_eq!(
            compute_returns(&request(&[], closed())),
            Err(ReturnsInputError::NoTimeframes)
        );
        assert_eq!(
            compute_returns(&request(
                &[ReturnTimeframe::FiveMinutes, ReturnTimeframe::FiveMinutes],
                closed()
            )),
            Err(ReturnsInputError::DuplicateTimeframe(
                ReturnTimeframe::FiveMinutes
            ))
        );

        let mut duplicated = request(&[ReturnTimeframe::FiveMinutes], closed());
        duplicated.instruments.push(closed().remove(0));
        assert_eq!(
            compute_returns(&duplicated),
            Err(ReturnsInputError::DuplicateInstrument(
                "fx:eur-usd".to_owned()
            ))
        );
    }

    #[test]
    fn a_shape_valid_but_impossible_timestamp_is_rejected() {
        let mut impossible = request(
            &[ReturnTimeframe::FiveMinutes],
            vec![window(
                "fx:eur-usd",
                "EUR/USD",
                InstrumentAvailability::Available,
                &[("2026-02-30T08:55:00.000Z", 116_842)],
            )],
        );
        assert_eq!(
            compute_returns(&impossible).map(|response| response.returns.len()),
            Err(ReturnsInputError::InvalidTimestamp {
                field: "fx:eur-usd.observed_at".to_owned(),
                error: crate::instant::InstantError::OutOfRange,
            })
        );

        impossible.calculated_at = "2026-08-12T09:00:60.000Z".to_owned();
        impossible.instruments[0].observations[0].observed_at =
            "2026-08-12T08:55:00.000Z".to_owned();
        assert_eq!(
            compute_returns(&impossible).map(|response| response.returns.len()),
            Err(ReturnsInputError::InvalidTimestamp {
                field: "calculated_at".to_owned(),
                error: crate::instant::InstantError::OutOfRange,
            })
        );
    }

    #[test]
    fn observations_must_ascend_and_stay_at_or_before_the_calculation() {
        assert_eq!(
            compute_returns(&request(
                &[ReturnTimeframe::FiveMinutes],
                vec![window(
                    "fx:eur-usd",
                    "EUR/USD",
                    InstrumentAvailability::Available,
                    &[
                        ("2026-08-12T09:00:00.000Z", 116_900),
                        ("2026-08-12T08:55:00.000Z", 116_842),
                    ],
                )],
            )),
            Err(ReturnsInputError::ObservationsNotAscending {
                instrument_id: "fx:eur-usd".to_owned()
            })
        );
        assert_eq!(
            compute_returns(&request(
                &[ReturnTimeframe::FiveMinutes],
                vec![window(
                    "fx:eur-usd",
                    "EUR/USD",
                    InstrumentAvailability::Available,
                    &[("2026-08-12T09:00:00.001Z", 116_900)],
                )],
            )),
            Err(ReturnsInputError::ObservationAfterCalculation {
                instrument_id: "fx:eur-usd".to_owned()
            })
        );
    }

    #[test]
    fn the_json_boundary_is_deterministic_and_reports_stable_error_codes() {
        let serialized = serde_json::to_string(&request(
            &[ReturnTimeframe::FiveMinutes],
            vec![window(
                "fx:eur-usd",
                "EUR/USD",
                InstrumentAvailability::Available,
                &[
                    ("2026-08-12T08:55:00.000Z", 116_842),
                    ("2026-08-12T09:00:00.000Z", 116_900),
                ],
            )],
        ))
        .expect("request serializes");
        assert_eq!(
            compute_returns_json(&serialized),
            compute_returns_json(&serialized)
        );

        let malformed = compute_returns_json("{ not json");
        assert!(
            malformed.contains(r#""code":"malformed_request""#),
            "unexpected envelope: {malformed}"
        );
        let unknown_field = compute_returns_json(r#"{"schema_version":"1.0.0","surprise":1}"#);
        assert!(
            unknown_field.contains(r#""code":"malformed_request""#),
            "unexpected envelope: {unknown_field}"
        );
    }
}
