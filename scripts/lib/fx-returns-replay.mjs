import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/**
 * Independent reimplementation of the FX returns calculation, used only to verify the committed
 * golden fixture.
 *
 * The Rust crate asserts that it reproduces the fixture; that alone would pass even if the fixture
 * had been written from the crate's own output and both shared a mistake. Recomputing the expected
 * values here, from a different language with a different time and integer implementation, is what
 * makes the fixture an independent check rather than a snapshot of current behaviour.
 */

const TIMEFRAME_MINUTES = new Map([
  ["PT5M", 5],
  ["PT15M", 15],
  ["PT1H", 60],
  ["PT4H", 240],
  ["P1D", 1440],
]);

const OUTCOME_STATES = new Set([
  "computed",
  "market_closed",
  "missing_observation",
  "stale_input",
  "insufficient_window",
  "invalid_price",
  "overflow",
]);

/**
 * The declared input-error codes, read from the contract rather than restated here so there is one
 * list to keep in step. A Rust test asserts the same list matches `ReturnsInputError::code`.
 */
const INPUT_ERROR_CODES = JSON.parse(
  await readFile("contracts/json-schema/v1/fx-returns-replay.schema.json", "utf8"),
).$defs.input_error_code.enum;

/**
 * Mirrors `MAX_PUBLISHED_UNITS`. The response crosses the WASM boundary as JSON, where an integer
 * is a double, so this — not `i64` — is the width a published value must fit.
 */
const MAX_PUBLISHED_UNITS = BigInt(Number.MAX_SAFE_INTEGER);

const absolute = (value) => (value < 0n ? -value : value);

function percentUnits(baseUnits, latestUnits, returnScale) {
  const numerator = (BigInt(latestUnits) - BigInt(baseUnits)) * 100n * 10n ** BigInt(returnScale);
  const denominator = BigInt(baseUnits);
  let quotient = numerator / denominator;
  if (absolute(numerator % denominator) * 2n >= absolute(denominator)) {
    quotient += numerator < 0n ? -1n : 1n;
  }
  return quotient;
}

function parseInstant(text, location) {
  assert.match(
    text,
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    `${location}: timestamp must be canonical millisecond UTC`,
  );
  const parsed = Date.parse(text);
  assert.ok(Number.isFinite(parsed), `${location}: ${text} is not a real instant`);
  // `Date.parse` accepts a few shape-valid impossibilities by normalizing them, so round-tripping
  // is what proves the fixture names the instant it claims.
  assert.equal(new Date(parsed).toISOString(), text, `${location}: ${text} is not a real instant`);
  return parsed;
}

function outcomeFor(window, timeframe, request, location) {
  if (window.availability === "market_closed") {
    return { state: "market_closed" };
  }
  if (window.availability === "unavailable") {
    return { state: "missing_observation", reason: "source_unavailable" };
  }
  if (window.observations.length === 0) {
    return { state: "missing_observation", reason: "no_observations" };
  }

  const observations = window.observations.map((observation, index) => ({
    at: parseInstant(observation.observed_at, `${location}.observations[${index}]`),
    units: observation.close_units,
  }));
  observations.forEach((observation, index) => {
    if (index > 0) {
      assert.ok(
        observation.at > observations[index - 1].at,
        `${location}: observations must strictly ascend`,
      );
    }
  });

  const calculatedAt = parseInstant(request.calculated_at, `${location}.calculated_at`);
  const latest = observations.at(-1);
  assert.ok(latest.at <= calculatedAt, `${location}: observation is later than the calculation`);

  // Compared in milliseconds: grading a truncated age would treat everything inside the discarded
  // fraction as fresh. The reported age is whole seconds, which is what the contract publishes.
  if (calculatedAt - latest.at > request.stale_after_seconds * 1000) {
    return { state: "stale_input", age_seconds: Math.trunc((calculatedAt - latest.at) / 1000) };
  }

  const requiredMinutes = TIMEFRAME_MINUTES.get(timeframe);
  assert.ok(requiredMinutes !== undefined, `${location}: unsupported timeframe ${timeframe}`);
  const availableMinutes = Math.trunc((latest.at - observations[0].at) / 60000);
  if (availableMinutes < requiredMinutes) {
    return {
      state: "insufficient_window",
      required_minutes: requiredMinutes,
      available_minutes: availableMinutes,
    };
  }

  const baseAt = latest.at - requiredMinutes * 60000;
  const base = observations.find((observation) => observation.at === baseAt);
  if (base === undefined) {
    return { state: "missing_observation", reason: "window_gap" };
  }

  const { min_units: min, max_units: max } = request.price_bounds;
  if (BigInt(base.units) < BigInt(min) || BigInt(base.units) > BigInt(max)) {
    return { state: "invalid_price", reason: "base_out_of_bounds" };
  }
  if (BigInt(latest.units) < BigInt(min) || BigInt(latest.units) > BigInt(max)) {
    return { state: "invalid_price", reason: "latest_out_of_bounds" };
  }

  const units = percentUnits(base.units, latest.units, request.return_scale);
  if (units > MAX_PUBLISHED_UNITS || units < -MAX_PUBLISHED_UNITS) {
    return { state: "overflow" };
  }
  return { state: "computed", units: Number(units) };
}

function latestObservation(window, request, location) {
  const last = window.observations.at(-1);
  if (last === undefined) {
    return null;
  }
  const at = parseInstant(last.observed_at, `${location}.latest_observation`);
  return {
    observed_at: last.observed_at,
    age_seconds: Math.trunc((parseInstant(request.calculated_at, location) - at) / 1000),
  };
}

function expectedResponse(request, location) {
  const timeframes = [...request.timeframes].sort(
    (left, right) => TIMEFRAME_MINUTES.get(left) - TIMEFRAME_MINUTES.get(right),
  );
  const instruments = [...request.instruments].sort((left, right) =>
    left.instrument_id.localeCompare(right.instrument_id, "en-US"),
  );

  return {
    schema_version: request.schema_version,
    algorithm_version: request.algorithm_version,
    calculated_at: request.calculated_at,
    price_scale: request.price_scale,
    return_scale: request.return_scale,
    return_unit: "percent",
    rounding: "half_away_from_zero",
    stale_after_seconds: request.stale_after_seconds,
    timeframes,
    returns: instruments.flatMap((window) =>
      timeframes.map((timeframe) => ({
        instrument_id: window.instrument_id,
        instrument: window.instrument,
        source_snapshot_id: window.source_snapshot_id,
        price_basis: window.price_basis,
        timeframe,
        latest_observation: latestObservation(
          window,
          request,
          `${location}.${window.instrument_id}`,
        ),
        outcome: outcomeFor(window, timeframe, request, `${location}.${window.instrument_id}`),
      })),
    ),
  };
}

/**
 * Asserts every number the response publishes survives `JSON.parse` unchanged.
 *
 * A response is transported as JSON, where an integer is a double, so an exact value beyond
 * `Number.MAX_SAFE_INTEGER` would be read back as a different number by any JavaScript consumer.
 */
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

export function validateFxReturnsReplaySemantics(fixture) {
  const observedStates = new Set();

  fixture.cases.forEach((testCase, index) => {
    const location = `cases[${index}] (${testCase.name})`;
    assert.deepEqual(
      testCase.expected,
      expectedResponse(testCase.request, location),
      `${location}: the committed expectation disagrees with an independent recomputation`,
    );
    assertEveryNumberIsExact(testCase.expected, `${location}.expected`);
    assert.ok(
      testCase.request.instruments.length > 0 && testCase.expected.returns.length > 0,
      `${location}: the response contract declares at least one return`,
    );
    for (const cell of testCase.expected.returns) {
      observedStates.add(cell.outcome.state);
    }
  });

  assert.deepEqual(
    [...observedStates].sort(),
    [...OUTCOME_STATES].sort(),
    "every outcome state must be exercised by a committed case",
  );

  const codes = new Set([
    ...fixture.rejected_requests.map((rejected) => rejected.expected_code),
    ...fixture.malformed_requests.map((malformed) => malformed.expected_code),
  ]);
  assert.deepEqual(
    [...codes].sort(),
    [...new Set(INPUT_ERROR_CODES)].sort(),
    "every input-error code must be exercised by a committed rejected request",
  );

  const names = fixture.cases
    .map((testCase) => testCase.name)
    .concat(fixture.rejected_requests.map((rejected) => rejected.name))
    .concat(fixture.malformed_requests.map((malformed) => malformed.name));
  assert.equal(new Set(names).size, names.length, "fixture case names must be unique");

  return true;
}
