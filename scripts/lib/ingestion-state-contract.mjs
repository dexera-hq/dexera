const OBSERVED_AT = "2026-08-12T09:00:00.000Z";
const COMPLETED_AT = "2026-08-12T08:59:30.000Z";

const base = {
  schema_version: "1.0.0",
  stream_id: "fx:universe",
  observed_at: OBSERVED_AT,
};

const lastGood = {
  attempt_id: "attempt:contract:1",
  completed_at: COMPLETED_AT,
  normalized_at: COMPLETED_AT,
  data_through_at: COMPLETED_AT,
  data_through_basis: "observed",
  batch_id: "batch:contract:1",
  source_id: "fixture:licensed-safe:synthetic-fx-v1",
  source_batch_id: "source-batch:contract:1",
  availability: "available",
  completeness: "complete",
  freshness: "fresh",
  counts: { expected_instruments: 1, accepted_instruments: 1, normalized_bars: 1 },
  manifest: {
    id: `manifest:sha256:${"a".repeat(64)}`,
    content_hash: `sha256:${"c".repeat(64)}`,
    byte_length: 1,
    revision: 1,
  },
  finding_codes: [],
};

function attempt(outcome, extra = {}) {
  return {
    attempt_id: "attempt:contract:1",
    outcome,
    completed_at: COMPLETED_AT,
    finding_codes: [],
    ...extra,
  };
}

/**
 * The published schema is the OpenAPI boundary, so it must reject documents the route can
 * never emit. Independent `state`, `degraded_reasons`, `last_good`, and `latest_attempt`
 * fields would otherwise admit contradictory ingestion states.
 */
const cases = [
  [
    "ready with both projections",
    true,
    {
      state: "ready",
      degraded_reasons: [],
      last_good: lastGood,
      latest_attempt: attempt("accepted"),
    },
  ],
  ["no history without projections", true, { state: "no_history", degraded_reasons: [] }],
  [
    "degraded with a failure reason",
    true,
    {
      state: "degraded",
      degraded_reasons: ["PERSISTENCE_FAILURE"],
      last_good: lastGood,
      latest_attempt: attempt("failed", { failure_code: "LEDGER_UNAVAILABLE" }),
    },
  ],
  [
    "degraded before any batch was accepted",
    true,
    {
      state: "degraded",
      degraded_reasons: ["PERSISTENCE_FAILURE"],
      latest_attempt: attempt("failed", { failure_code: "OBJECT_STORE_UNAVAILABLE" }),
    },
  ],
  [
    "unknown coverage reported as such",
    true,
    {
      state: "degraded",
      degraded_reasons: ["STALE", "COVERAGE_UNKNOWN"],
      last_good: {
        ...lastGood,
        freshness: "stale",
        data_through_at: undefined,
        data_through_basis: "unknown",
      },
      latest_attempt: attempt("accepted"),
    },
  ],
  [
    "unknown coverage carrying a timestamp anyway",
    false,
    {
      state: "degraded",
      degraded_reasons: ["STALE", "COVERAGE_UNKNOWN"],
      last_good: { ...lastGood, freshness: "stale", data_through_basis: "unknown" },
      latest_attempt: attempt("accepted"),
    },
  ],
  [
    "unknown coverage without its reason",
    false,
    {
      state: "degraded",
      degraded_reasons: ["STALE"],
      last_good: {
        ...lastGood,
        freshness: "stale",
        data_through_at: undefined,
        data_through_basis: "unknown",
      },
      latest_attempt: attempt("accepted"),
    },
  ],
  [
    "ready on an unknown anchor",
    false,
    {
      state: "ready",
      degraded_reasons: [],
      last_good: { ...lastGood, data_through_at: undefined, data_through_basis: "unknown" },
      latest_attempt: attempt("accepted"),
    },
  ],
  [
    "ungraded batch claiming an observed anchor",
    false,
    {
      state: "degraded",
      degraded_reasons: ["EMPTY", "MARKET_CLOSED"],
      last_good: {
        ...lastGood,
        freshness: "not_applicable",
        completeness: "empty",
        availability: "market_closed",
      },
      latest_attempt: attempt("accepted"),
    },
  ],
  [
    "ready without a retained batch",
    false,
    { state: "ready", degraded_reasons: [], latest_attempt: attempt("accepted") },
  ],
  [
    "ready alongside degradation reasons",
    false,
    {
      state: "ready",
      degraded_reasons: ["STALE"],
      last_good: lastGood,
      latest_attempt: attempt("accepted"),
    },
  ],
  [
    "no history alongside projections",
    false,
    {
      state: "no_history",
      degraded_reasons: [],
      last_good: lastGood,
      latest_attempt: attempt("accepted"),
    },
  ],
  [
    "degraded without a reason while a batch is retained",
    false,
    {
      state: "degraded",
      degraded_reasons: [],
      last_good: lastGood,
      latest_attempt: attempt("accepted"),
    },
  ],
  [
    "ready with a failed latest attempt",
    false,
    {
      state: "ready",
      degraded_reasons: [],
      last_good: lastGood,
      latest_attempt: attempt("failed", { failure_code: "LEDGER_UNAVAILABLE" }),
    },
  ],
  [
    "ready with stale last-good data",
    false,
    {
      state: "ready",
      degraded_reasons: [],
      last_good: { ...lastGood, freshness: "stale" },
      latest_attempt: attempt("accepted"),
    },
  ],
  [
    "persistence failure alongside an accepted latest attempt",
    false,
    {
      state: "degraded",
      degraded_reasons: ["PERSISTENCE_FAILURE"],
      last_good: lastGood,
      latest_attempt: attempt("accepted"),
    },
  ],
  [
    "quarantine reason missing for a quarantined attempt",
    false,
    {
      state: "degraded",
      degraded_reasons: ["STALE"],
      last_good: { ...lastGood, freshness: "stale" },
      latest_attempt: attempt("quarantined"),
    },
  ],
  [
    "stale reason without a retained batch",
    false,
    {
      state: "degraded",
      degraded_reasons: ["STALE", "PERSISTENCE_FAILURE"],
      latest_attempt: attempt("failed", { failure_code: "LEDGER_UNAVAILABLE" }),
    },
  ],
  [
    "stale reason disagreeing with last-good freshness",
    false,
    {
      state: "degraded",
      degraded_reasons: ["STALE"],
      last_good: lastGood,
      latest_attempt: attempt("accepted"),
    },
  ],
  [
    "graded batch without observation coverage",
    false,
    {
      state: "ready",
      degraded_reasons: [],
      last_good: { ...lastGood, data_through_at: undefined },
      latest_attempt: attempt("accepted"),
    },
  ],
  [
    "failed attempt without a failure code",
    false,
    {
      state: "degraded",
      degraded_reasons: ["PERSISTENCE_FAILURE"],
      last_good: lastGood,
      latest_attempt: attempt("failed"),
    },
  ],
  [
    "non-failed attempt carrying a failure code",
    false,
    {
      state: "degraded",
      degraded_reasons: ["STALE"],
      last_good: { ...lastGood, freshness: "stale" },
      latest_attempt: attempt("accepted", { failure_code: "LEDGER_UNAVAILABLE" }),
    },
  ],
];

export function assertIngestionStateContract(ajv, schemaId) {
  const validate = ajv.getSchema(schemaId);
  if (validate === undefined) {
    throw new Error(`Validator was not registered for ${schemaId}`);
  }
  for (const [label, expected, document] of cases) {
    if (validate({ ...base, ...document }) !== expected) {
      throw new Error(
        expected
          ? `Ingestion state contract rejects a reachable state: ${label}`
          : `Ingestion state contract accepts a contradictory state: ${label}`,
      );
    }
  }
}
