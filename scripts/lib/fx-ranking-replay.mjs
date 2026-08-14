import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/**
 * Independent reimplementation of the FX mover ranking, used only to verify the committed golden
 * fixture.
 *
 * The Rust crate asserts that it reproduces the fixture; that alone would pass even if the fixture
 * had been written from the crate's own output and both shared a mistake. Recomputing the expected
 * ranking here, in a different language, is what makes the fixture an independent check rather than
 * a snapshot of current behaviour.
 *
 * This deliberately does not recompute the returns artifact — `fx-returns-replay.mjs` owns that.
 * Here the artifact is taken as given and only the ranking is re-derived from it.
 */

const RANKING_SCHEMA = "contracts/json-schema/v1/fx-ranking-replay.schema.json";

/** Read from the contract rather than restated, so there is one list to keep in step. */
const INPUT_ERROR_CODES = JSON.parse(await readFile(RANKING_SCHEMA, "utf8")).$defs.input_error_code
  .enum;

const EXCLUSION_REASONS = new Set([
  "intentionally_excluded",
  "catalog_unavailable",
  "license_withheld",
  "market_closed",
  "source_unavailable",
  "no_observations",
  "window_gap",
  "insufficient_window",
  "stale_excluded",
  "implausible_price",
  "unpublishable",
  "missing_return",
]);

const COVERAGE_STATES = new Set(["complete", "partial", "insufficient"]);

/** Only processing and display bear on producing a ranking score. */
const WITHHOLDING_RESTRICTIONS = new Set(["processing_not_permitted", "display_not_permitted"]);

function parseInstant(text, location) {
  assert.match(
    text,
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    `${location}: timestamp must be canonical millisecond UTC`,
  );
  const parsed = Date.parse(text);
  assert.ok(Number.isFinite(parsed), `${location}: ${text} is not a real instant`);
  assert.equal(new Date(parsed).toISOString(), text, `${location}: ${text} is not a real instant`);
  return parsed;
}

function permitsRanking(licensing) {
  if (licensing.state !== "restricted") {
    return true;
  }
  return !licensing.restrictions.some((restriction) => WITHHOLDING_RESTRICTIONS.has(restriction));
}

/** Maps a return outcome onto the published freshness and the reason there is no score. */
function fromOutcome(outcome) {
  switch (outcome.state) {
    case "computed":
      return { freshness: "fresh", score: outcome.units };
    case "market_closed":
      return { freshness: "market_closed", excluded: "market_closed" };
    case "missing_observation":
      return outcome.reason === "window_gap"
        ? { freshness: "partial", excluded: "window_gap" }
        : { freshness: "unavailable", excluded: outcome.reason };
    case "stale_input":
      return { freshness: "stale", excluded: "stale_excluded" };
    case "insufficient_window":
      return { freshness: "partial", excluded: "insufficient_window" };
    case "invalid_price":
      return { freshness: "unavailable", excluded: "implausible_price" };
    case "overflow":
      return { freshness: "unavailable", excluded: "unpublishable" };
    default:
      throw new Error(`unsupported outcome state ${outcome.state}`);
  }
}

function resolve(eligible, cell, request, location) {
  const calculatedAt = parseInstant(request.returns.calculated_at, `${location}.calculated_at`);
  const latest = cell?.latest_observation ?? null;
  let observedAt = null;
  if (latest !== null) {
    observedAt = parseInstant(latest.observed_at, `${location}.${eligible.instrument_id}`);
    assert.equal(
      Math.trunc((calculatedAt - observedAt) / 1000),
      latest.age_seconds,
      `${location}.${eligible.instrument_id}: reported age disagrees with the instants`,
    );
  }

  const base = {
    instrument_id: eligible.instrument_id,
    instrument: eligible.instrument,
    timeframe: request.timeframe,
    latest_observed_at: latest === null ? null : latest.observed_at,
    age_seconds: latest === null ? null : latest.age_seconds,
    source_snapshot_id: cell === undefined ? null : cell.source_snapshot_id,
  };

  // Catalog intent, then catalog availability, then the licence, then the return.
  if (eligible.availability === "intentionally_excluded") {
    return { ...base, freshness: "unavailable", excluded: "intentionally_excluded" };
  }
  if (eligible.availability === "unavailable") {
    return { ...base, freshness: "unavailable", excluded: "catalog_unavailable" };
  }
  if (!permitsRanking(eligible.licensing)) {
    return { ...base, freshness: "unavailable", excluded: "license_withheld" };
  }
  if (cell === undefined) {
    return { ...base, freshness: "unavailable", excluded: "missing_return" };
  }
  assert.equal(
    cell.instrument,
    eligible.instrument,
    `${location}.${eligible.instrument_id}: eligible symbol differs from the artifact`,
  );

  const resolved = fromOutcome(cell.outcome);
  if (resolved.excluded !== undefined) {
    return { ...base, freshness: resolved.freshness, excluded: resolved.excluded };
  }

  // Graded from the instant, not the reported age: comparing a truncated age would treat
  // everything inside the discarded fraction as current.
  assert.ok(
    observedAt !== null,
    `${location}.${eligible.instrument_id}: computed without an instant`,
  );
  const withinFresh =
    calculatedAt - observedAt <= request.freshness_thresholds.fresh_max_age_seconds * 1000;
  return { ...base, freshness: withinFresh ? "fresh" : "delayed", score: resolved.score };
}

export function rankingFor(request, location) {
  const cells = new Map();
  for (const cell of request.returns.returns) {
    if (cell.timeframe === request.timeframe) {
      cells.set(cell.instrument_id, cell);
    }
  }

  const eligible = [...request.eligible].sort((left, right) =>
    left.instrument_id.localeCompare(right.instrument_id, "en-US"),
  );
  const resolved = eligible.map((entry) =>
    resolve(entry, cells.get(entry.instrument_id), request, location),
  );

  const scored = resolved.filter((entry) => entry.score !== undefined);
  const scoreOf = (entry) => Math.abs(entry.score);
  scored.sort(
    (left, right) =>
      scoreOf(right) - scoreOf(left) ||
      left.instrument_id.localeCompare(right.instrument_id, "en-US"),
  );

  const groupSizes = new Map();
  for (const entry of scored) {
    groupSizes.set(scoreOf(entry), (groupSizes.get(scoreOf(entry)) ?? 0) + 1);
  }

  const row = (entry, placement, exclusion_reason, uncertainty) => ({
    instrument_id: entry.instrument_id,
    instrument: entry.instrument,
    timeframe: entry.timeframe,
    freshness: entry.freshness,
    latest_observed_at: entry.latest_observed_at,
    age_seconds: entry.age_seconds,
    source_snapshot_id: entry.source_snapshot_id,
    is_excluded: placement === null,
    placement,
    exclusion_reason,
    uncertainty,
  });

  const rows = scored.map((entry, index) => {
    const tieGroupSize = groupSizes.get(scoreOf(entry));
    const uncertainty = [];
    if (entry.freshness === "delayed") {
      uncertainty.push("delayed_input");
    }
    if (tieGroupSize > 1) {
      uncertainty.push("tie_broken_by_code");
    }
    return row(
      entry,
      {
        rank: index + 1,
        score_units: scoreOf(entry),
        return_units: entry.score,
        tie_group_size: tieGroupSize,
      },
      null,
      uncertainty,
    );
  });
  for (const entry of resolved) {
    if (entry.excluded !== undefined) {
      rows.push(row(entry, null, entry.excluded, []));
    }
  }

  const ranked = scored.length;
  const eligibleCount = resolved.length;
  let coverage;
  if (ranked < request.minimum_ranked) {
    coverage = {
      state: "insufficient",
      ranked,
      eligible: eligibleCount,
      minimum: request.minimum_ranked,
    };
  } else if (ranked === eligibleCount) {
    coverage = { state: "complete", ranked, eligible: eligibleCount };
  } else {
    coverage = { state: "partial", ranked, eligible: eligibleCount };
  }

  return {
    schema_version: request.schema_version,
    algorithm_version: request.algorithm_version,
    ranked_at: request.ranked_at,
    timeframe: request.timeframe,
    materiality: request.materiality,
    freshness_thresholds: request.freshness_thresholds,
    returns_algorithm_version: request.returns.algorithm_version,
    returns_calculated_at: request.returns.calculated_at,
    return_scale: request.returns.return_scale,
    coverage,
    rows,
  };
}

/** Every number a ranking publishes must survive `JSON.parse` unchanged. */
function assertEveryNumberIsExact(value, location) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertEveryNumberIsExact(entry, `${location}[${index}]`));
    return;
  }
  if (typeof value === "number") {
    assert.ok(Number.isSafeInteger(value), `${location}: ${value} does not survive a JSON number`);
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, entry] of Object.entries(value)) {
      assertEveryNumberIsExact(entry, `${location}.${key}`);
    }
  }
}

function assertRowInvariants(response, location) {
  const ranks = response.rows
    .filter((entry) => !entry.is_excluded)
    .map((entry) => entry.placement.rank);
  assert.deepEqual(
    ranks,
    ranks.map((_, index) => index + 1),
    `${location}: ranked rows must carry distinct consecutive ranks in order`,
  );
  for (const entry of response.rows) {
    assert.equal(
      entry.is_excluded,
      entry.placement === null,
      `${location}.${entry.instrument_id}: is_excluded must agree with the placement`,
    );
    assert.equal(
      entry.is_excluded,
      entry.exclusion_reason !== null,
      `${location}.${entry.instrument_id}: an excluded row must state exactly one reason`,
    );
    if (!entry.is_excluded) {
      // The acceptance criterion: a stale, unavailable or closed input must never reach a score.
      assert.ok(
        entry.freshness === "fresh" || entry.freshness === "delayed",
        `${location}.${entry.instrument_id}: ${entry.freshness} input cannot carry a score`,
      );
    }
  }
  const excluded = response.rows.filter((entry) => entry.is_excluded).map((e) => e.instrument_id);
  assert.deepEqual(
    excluded,
    [...excluded].sort((a, b) => a.localeCompare(b, "en-US")),
    `${location}: excluded rows must follow canonical instrument order`,
  );
}

export function validateFxRankingReplaySemantics(fixture) {
  const observedReasons = new Set();
  const observedCoverage = new Set();

  fixture.cases.forEach((testCase, index) => {
    const location = `cases[${index}] (${testCase.name})`;
    assert.deepEqual(
      testCase.expected,
      rankingFor(testCase.request, location),
      `${location}: the committed expectation disagrees with an independent recomputation`,
    );
    assertEveryNumberIsExact(testCase.expected, `${location}.expected`);
    assertRowInvariants(testCase.expected, location);
    observedCoverage.add(testCase.expected.coverage.state);
    for (const entry of testCase.expected.rows) {
      if (entry.exclusion_reason !== null) {
        observedReasons.add(entry.exclusion_reason);
      }
    }
  });

  assert.deepEqual(
    [...observedReasons].sort(),
    [...EXCLUSION_REASONS].sort(),
    "every exclusion reason must be exercised by a committed case",
  );
  assert.deepEqual(
    [...observedCoverage].sort(),
    [...COVERAGE_STATES].sort(),
    "every coverage state must be exercised by a committed case",
  );

  const codes = new Set([
    ...fixture.rejected_requests.map((entry) => entry.expected_code),
    ...fixture.malformed_requests.map((entry) => entry.expected_code),
  ]);
  assert.deepEqual(
    [...codes].sort(),
    [...new Set(INPUT_ERROR_CODES)].sort(),
    "every input-error code must be exercised by a committed rejected request",
  );

  const names = fixture.cases
    .map((entry) => entry.name)
    .concat(fixture.rejected_requests.map((entry) => entry.name))
    .concat(fixture.malformed_requests.map((entry) => entry.name));
  assert.equal(new Set(names).size, names.length, "fixture case names must be unique");

  return true;
}
