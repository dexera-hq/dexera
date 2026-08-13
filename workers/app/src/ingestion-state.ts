import type {
  IngestionState,
  ProviderBatchFindingCode,
} from "../../../contracts/generated/typescript/contracts";
import {
  FX_INSTRUMENT_CATALOG,
  PROVIDER_BATCH_FINDING_CODES,
  PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT,
  PROVIDER_BATCH_MAX_INSTRUMENTS,
  SCHEMA_VERSION,
} from "../../../contracts/generated/typescript/contracts";
import { apiError, json } from "./http";
import type {
  DegradedReason,
  IngestionStateReader,
  StoredIngestionState,
  StoredLastGood,
  StoredLatestAttempt,
} from "./ingestion-state-types";
import { IngestionStateContractError } from "./ingestion-state-types";

export const INGESTION_STREAM_ID = "fx:universe";

const STREAM_ID_PATTERN = /^fx:[a-z0-9][a-z0-9:.-]*$/;
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const BATCH_ID_PATTERN = /^batch:[a-z0-9][a-z0-9:.-]*$/;
const SOURCE_ID_PATTERN = /^(?:fixture|source):[a-z0-9][a-z0-9:.-]*$/;
const SOURCE_BATCH_ID_PATTERN = /^source-batch:[a-z0-9][a-z0-9:.-]*$/;
const MANIFEST_ID_PATTERN = /^manifest:sha256:[a-f0-9]{64}$/;
const CONTENT_HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;
const FAILURE_CODE_PATTERN = /^[A-Z0-9_]+$/;

const findingCodes = new Set<string>(PROVIDER_BATCH_FINDING_CODES);

/**
 * Canonical age thresholds, reused from the instrument catalog rather than restated here so
 * this route cannot drift from the published freshness policy.
 */
const freshnessPolicy = FX_INSTRUMENT_CATALOG.freshness_policies[0];

/**
 * The ledger only GLOB-matches timestamp shape, so an impossible calendar date can be
 * persisted. `toISOString` throws on those, so the instant is range-checked first.
 */
function isCanonicalTimestamp(value: string): boolean {
  if (!TIMESTAMP_PATTERN.test(value)) {
    return false;
  }
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function areKnownFindingCodes(codes: ProviderBatchFindingCode[]): boolean {
  return new Set(codes).size === codes.length && codes.every((code) => findingCodes.has(code));
}

/**
 * Re-grades the retained batch against the age of the read. The stored value was graded once
 * at ingest and is immutable, so a stalled pipeline that never records another attempt would
 * otherwise keep reporting the freshness it had when it was still alive.
 *
 * The age is measured from `data_through_at`, the oldest observation end the batch covers,
 * which is the anchor normalization itself grades against. Measuring from normalization or
 * commit time would hide the gap between the newest observation and its ingestion.
 */
function observedFreshnessOf(
  lastGood: StoredLastGood,
  observedAt: Date,
): StoredLastGood["freshness"] {
  const coverage = lastGood.dataThrough;
  if (lastGood.availability !== "available" || !("at" in coverage)) {
    // Market-closed and unavailable batches legitimately stop producing observations, and an
    // unknown anchor cannot be re-graded at all, so elapsed time must not be read as decay.
    return lastGood.freshness;
  }
  const ageSeconds = (observedAt.getTime() - new Date(coverage.at).getTime()) / 1000;
  if (ageSeconds > freshnessPolicy.delayed_max_age_seconds) {
    return "stale";
  }
  if (ageSeconds > freshnessPolicy.fresh_max_age_seconds) {
    return lastGood.freshness === "stale" ? "stale" : "delayed";
  }
  return lastGood.freshness;
}

/**
 * Derives every degradation signal separately so a delayed, stale, partial, closed,
 * unavailable, quarantined, rejected, or persistence-failure condition stays visible
 * instead of collapsing into a single opaque status.
 */
function degradedReasons(state: StoredIngestionState, observedAt: Date): DegradedReason[] {
  const reasons: DegradedReason[] = [];
  const { lastGood, latestAttempt } = state;
  const observedFreshness =
    lastGood === undefined ? undefined : observedFreshnessOf(lastGood, observedAt);
  if (observedFreshness === "delayed") {
    reasons.push("DELAYED");
  }
  if (observedFreshness === "stale") {
    reasons.push("STALE");
  }
  // Kept distinct: an empty market-closed batch is legitimately empty, not partially covered.
  if (lastGood?.completeness === "partial") {
    reasons.push("PARTIAL");
  }
  if (lastGood?.completeness === "empty") {
    reasons.push("EMPTY");
  }
  if (lastGood?.availability === "market_closed") {
    reasons.push("MARKET_CLOSED");
  }
  if (lastGood?.availability === "unavailable") {
    reasons.push("UNAVAILABLE");
  }
  if (latestAttempt?.outcome === "quarantined") {
    reasons.push("QUARANTINED");
  }
  if (latestAttempt?.outcome === "rejected") {
    reasons.push("REJECTED");
  }
  // An unknown anchor means freshness cannot be re-graded, so readiness must never be claimed.
  if (lastGood?.dataThrough.basis === "unknown") {
    reasons.push("COVERAGE_UNKNOWN");
  }
  if (latestAttempt?.outcome === "failed") {
    reasons.push("PERSISTENCE_FAILURE");
  }
  return reasons;
}

/** Publishes the freshness observed at read time so reasons and fields cannot contradict. */
function lastGoodPayload(
  lastGood: StoredLastGood,
  observedFreshness: StoredLastGood["freshness"],
): NonNullable<IngestionState["last_good"]> {
  return {
    attempt_id: lastGood.attemptId,
    completed_at: lastGood.completedAt,
    normalized_at: lastGood.normalizedAt,
    ...("at" in lastGood.dataThrough ? { data_through_at: lastGood.dataThrough.at } : {}),
    data_through_basis: lastGood.dataThrough.basis,
    batch_id: lastGood.batchId,
    source_id: lastGood.sourceId,
    source_batch_id: lastGood.sourceBatchId,
    availability: lastGood.availability,
    completeness: lastGood.completeness,
    freshness: observedFreshness,
    counts: {
      expected_instruments: lastGood.expectedInstrumentCount,
      accepted_instruments: lastGood.acceptedInstrumentCount,
      normalized_bars: lastGood.normalizedBarCount,
    },
    manifest: {
      id: lastGood.manifest.id,
      content_hash: lastGood.manifest.contentHash,
      byte_length: lastGood.manifest.byteLength,
      revision: lastGood.manifest.revision,
    },
    finding_codes: lastGood.findingCodes,
  };
}

function latestAttemptPayload(
  attempt: StoredLatestAttempt,
): NonNullable<IngestionState["latest_attempt"]> {
  return {
    attempt_id: attempt.attemptId,
    outcome: attempt.outcome,
    completed_at: attempt.completedAt,
    ...(attempt.failureCode === undefined ? {} : { failure_code: attempt.failureCode }),
    finding_codes: attempt.findingCodes,
  };
}

/** The published basis and timestamp must agree, and an anchor is required to claim one. */
function hasAnchorWhenClaimed(lastGood: NonNullable<IngestionState["last_good"]>): boolean {
  const anchored =
    lastGood.data_through_basis === "observed" ||
    lastGood.data_through_basis === "estimated_lower_bound";
  if (anchored !== (lastGood.data_through_at !== undefined)) {
    return false;
  }
  return (
    (lastGood.freshness === "not_applicable") === (lastGood.data_through_basis === "not_applicable")
  );
}

function isValidLastGood(lastGood: NonNullable<IngestionState["last_good"]>): boolean {
  const { counts } = lastGood;
  return (
    lastGood.attempt_id.length > 0 &&
    isCanonicalTimestamp(lastGood.completed_at) &&
    isCanonicalTimestamp(lastGood.normalized_at) &&
    lastGood.normalized_at <= lastGood.completed_at &&
    (lastGood.data_through_at === undefined ||
      (isCanonicalTimestamp(lastGood.data_through_at) &&
        lastGood.data_through_at <= lastGood.normalized_at)) &&
    hasAnchorWhenClaimed(lastGood) &&
    BATCH_ID_PATTERN.test(lastGood.batch_id) &&
    SOURCE_ID_PATTERN.test(lastGood.source_id) &&
    SOURCE_BATCH_ID_PATTERN.test(lastGood.source_batch_id) &&
    Number.isInteger(counts.expected_instruments) &&
    counts.expected_instruments >= 1 &&
    counts.expected_instruments <= PROVIDER_BATCH_MAX_INSTRUMENTS &&
    Number.isInteger(counts.accepted_instruments) &&
    counts.accepted_instruments >= 0 &&
    counts.accepted_instruments <= counts.expected_instruments &&
    Number.isInteger(counts.normalized_bars) &&
    counts.normalized_bars >= 0 &&
    counts.normalized_bars <=
      PROVIDER_BATCH_MAX_INSTRUMENTS * PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT &&
    MANIFEST_ID_PATTERN.test(lastGood.manifest.id) &&
    CONTENT_HASH_PATTERN.test(lastGood.manifest.content_hash) &&
    Number.isInteger(lastGood.manifest.byte_length) &&
    lastGood.manifest.byte_length >= 1 &&
    Number.isInteger(lastGood.manifest.revision) &&
    lastGood.manifest.revision >= 1 &&
    areKnownFindingCodes(lastGood.finding_codes)
  );
}

function isValidLatestAttempt(attempt: NonNullable<IngestionState["latest_attempt"]>): boolean {
  // The contract couples the two: only a failed attempt carries a failure code.
  const failureCodeMatchesOutcome =
    attempt.outcome === "failed"
      ? attempt.failure_code !== undefined && FAILURE_CODE_PATTERN.test(attempt.failure_code)
      : attempt.failure_code === undefined;
  return (
    attempt.attempt_id.length > 0 &&
    isCanonicalTimestamp(attempt.completed_at) &&
    failureCodeMatchesOutcome &&
    areKnownFindingCodes(attempt.finding_codes)
  );
}

/**
 * Validates persisted ledger data before it becomes an operator response, including the
 * cross-field invariant that the retained batch cannot post-date the latest attempt.
 */
function isValidIngestionState(state: IngestionState): boolean {
  const { last_good: lastGood, latest_attempt: latestAttempt } = state;
  if (!STREAM_ID_PATTERN.test(state.stream_id) || !isCanonicalTimestamp(state.observed_at)) {
    return false;
  }
  if (lastGood !== undefined && !isValidLastGood(lastGood)) {
    return false;
  }
  if (latestAttempt !== undefined && !isValidLatestAttempt(latestAttempt)) {
    return false;
  }
  if (lastGood === undefined || latestAttempt === undefined) {
    return true;
  }
  return lastGood.completed_at <= latestAttempt.completed_at;
}

function contractViolation(requestId: string): Response {
  return apiError(
    "ingestion_state_contract_violation",
    "The persisted ingestion state does not match the supported contract.",
    500,
    requestId,
  );
}

export async function handleIngestionStateRequest(
  request: Request,
  requestId: () => string,
  reader: IngestionStateReader | undefined,
  now: () => Date = () => new Date(),
): Promise<Response> {
  if (request.method !== "GET") {
    return apiError(
      "method_not_allowed",
      "The ingestion state endpoint only accepts GET requests.",
      405,
      requestId(),
      { allow: "GET" },
    );
  }

  if (reader === undefined) {
    return apiError(
      "configuration_error",
      "The ingestion ledger is not configured correctly.",
      500,
      requestId(),
    );
  }

  let stored: StoredIngestionState;
  try {
    stored = await reader.read(INGESTION_STREAM_ID);
  } catch (error) {
    if (error instanceof IngestionStateContractError) {
      return contractViolation(requestId());
    }
    return apiError(
      "ingestion_state_unavailable",
      "The ingestion ledger is temporarily unavailable.",
      503,
      requestId(),
    );
  }

  const observedAt = now();
  const reasons = degradedReasons(stored, observedAt);
  const hasHistory = stored.lastGood !== undefined || stored.latestAttempt !== undefined;
  const state: IngestionState = {
    schema_version: SCHEMA_VERSION,
    stream_id: stored.streamId,
    observed_at: observedAt.toISOString(),
    state: !hasHistory
      ? "no_history"
      : reasons.length > 0 || stored.lastGood === undefined
        ? "degraded"
        : "ready",
    degraded_reasons: reasons,
    ...(stored.lastGood === undefined
      ? {}
      : {
          last_good: lastGoodPayload(
            stored.lastGood,
            observedFreshnessOf(stored.lastGood, observedAt),
          ),
        }),
    ...(stored.latestAttempt === undefined
      ? {}
      : { latest_attempt: latestAttemptPayload(stored.latestAttempt) }),
  };

  if (!isValidIngestionState(state)) {
    return contractViolation(requestId());
  }

  return json(state);
}
