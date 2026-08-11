import type {
  Environment,
  MarketJob as ContractMarketJob,
} from "../../../contracts/generated/typescript/contracts";
import {
  ENVIRONMENTS,
  MARKET_JOB_KINDS,
  SCHEMA_VERSION,
} from "../../../contracts/generated/typescript/contracts";

export type MarketJob = ContractMarketJob;

const MARKET_JOB_KEYS = new Set([
  "id",
  "schema_version",
  "kind",
  "scheduled_at",
  "correlation_id",
  "idempotency_key",
  "attempt",
  "environment",
  "expected_instruments",
  "algorithm_version",
  "payload",
  "payload_ref",
]);
const INSTRUMENT_PATTERN = /^[A-Z]{3}\/[A-Z]{3}$/;
const CANONICAL_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isRfc3339(value: unknown): value is string {
  return (
    typeof value === "string" &&
    CANONICAL_UTC_PATTERN.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

export function isEnvironment(value: unknown): value is Environment {
  return typeof value === "string" && ENVIRONMENTS.some((environment) => environment === value);
}

export function isMarketJob(value: unknown): value is MarketJob {
  if (!isRecord(value) || Object.keys(value).some((key) => !MARKET_JOB_KEYS.has(key))) {
    return false;
  }

  const instruments = value.expected_instruments;
  const hasPayload = Object.hasOwn(value, "payload");
  const hasPayloadReference = Object.hasOwn(value, "payload_ref");

  return (
    isNonEmptyString(value.id) &&
    value.schema_version === SCHEMA_VERSION &&
    typeof value.kind === "string" &&
    MARKET_JOB_KINDS.some((kind) => kind === value.kind) &&
    isRfc3339(value.scheduled_at) &&
    isNonEmptyString(value.correlation_id) &&
    isNonEmptyString(value.idempotency_key) &&
    typeof value.attempt === "number" &&
    Number.isInteger(value.attempt) &&
    value.attempt >= 1 &&
    isEnvironment(value.environment) &&
    Array.isArray(instruments) &&
    instruments.every(
      (instrument) => typeof instrument === "string" && INSTRUMENT_PATTERN.test(instrument),
    ) &&
    new Set(instruments).size === instruments.length &&
    isNonEmptyString(value.algorithm_version) &&
    !(hasPayload && hasPayloadReference) &&
    (!hasPayload || isRecord(value.payload)) &&
    (!hasPayloadReference || isNonEmptyString(value.payload_ref))
  );
}

export function createMarketJob(scheduledAt: number, environment: Environment): MarketJob {
  if (!Number.isFinite(scheduledAt)) {
    throw new RangeError("scheduledAt must be a finite Unix timestamp");
  }

  const timestamp = new Date(scheduledAt).toISOString();
  const minute = timestamp.slice(0, 16);
  return {
    id: `market-job:${minute}`,
    schema_version: SCHEMA_VERSION,
    kind: "ingest_universe",
    scheduled_at: timestamp,
    correlation_id: `minute:${minute}`,
    idempotency_key: `ingest-universe:${minute}`,
    attempt: 1,
    environment,
    expected_instruments: [],
    algorithm_version: "foundation-v1",
  };
}
