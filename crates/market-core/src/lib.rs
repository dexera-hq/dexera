//! Portable deterministic market arithmetic for Dexera.
//!
//! Nothing here reads a clock, a socket, or a database. Every calculation is a pure function of a
//! versioned request, which is what lets a published number be replayed from its recorded inputs
//! and lets the native and WASM builds be checked against the same committed fixtures.

mod decimal;
mod instant;
mod ranking;
mod replay;
mod returns;

pub use decimal::{FixedDecimal, FixedDecimalError, MAX_SCALE};
pub use instant::{CanonicalInstant, InstantError};
pub use ranking::{
    CatalogAvailability, Coverage, EligibleInstrument, ExclusionReason, FreshnessThresholds,
    LicenseRestriction, LicensingState, MaterialityBasis, RANKING_ALGORITHM_VERSION,
    RANKING_SCHEMA_VERSION, RankedPlacement, RankedRow, RankingInputError, RankingRequest,
    RankingResponse, RowFreshness, UncertaintyFlag, rank_movers, rank_movers_json,
};
pub use replay::{ranking_replay_mismatches, returns_replay_mismatches, smoke_output_json};
pub use returns::{
    InstrumentAvailability, InstrumentWindow, InvalidPriceReason, LatestObservation,
    MAX_PUBLISHED_UNITS, MAX_RETURN_SCALE, MIN_RETURN_SCALE, MissingReason, Observation,
    PriceBasis, PriceBounds, RETURN_UNIT, RETURNS_ALGORITHM_VERSION, RETURNS_SCHEMA_VERSION,
    ROUNDING_MODE, ReturnCell, ReturnOutcome, ReturnTimeframe, ReturnsInputError, ReturnsRequest,
    ReturnsResponse, compute_returns, compute_returns_json,
};

use wasm_bindgen::prelude::*;

/// Runs the committed fixed-point fixture through the WASM export.
///
/// # Panics
///
/// Panics if the repository-owned fixture is invalid or cannot be represented at scale five.
#[wasm_bindgen]
#[must_use]
pub fn wasm_smoke_output_json() -> String {
    smoke_output_json()
}

/// Ranks movers from a serialized request through the WASM export.
///
/// Shares one implementation with the native path so the two cannot diverge.
#[wasm_bindgen]
#[must_use]
pub fn wasm_ranking_json(request_json: &str) -> String {
    rank_movers_json(request_json)
}

/// Computes returns from a serialized request through the WASM export.
///
/// Shares one implementation with the native path so the two cannot diverge.
#[wasm_bindgen]
#[must_use]
pub fn wasm_returns_json(request_json: &str) -> String {
    compute_returns_json(request_json)
}
