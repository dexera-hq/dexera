import {
  CODE_PRIORITY,
  INSTRUMENT_PRIORITY,
  PROVIDER_BATCH_FINDING_CODES,
  assertCanonicalInstrument,
  fail,
  timestamp,
} from "./provider-batch-values.mjs";

export const ROOT_FIELDS = new Set([
  "id",
  "schema_version",
  "source",
  "licensing",
  "normalized_at",
  "window_start",
  "window_end",
  "expected_instruments",
  "availability",
  "completeness",
  "freshness",
  "validation",
  "instruments",
  "findings",
]);
export const SOURCE_FIELDS = new Set([
  "id",
  "schema_version",
  "source_id",
  "source_batch_id",
  "provider_at",
  "received_at",
]);
export const SERIES_FIELDS = new Set([
  "instrument_id",
  "instrument",
  "availability",
  "completeness",
  "freshness",
  "bars",
]);
const FINDING_FIELDS = new Set(["code", "severity", "scope", "instrument", "observed_at"]);

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function assertAllowedFields(value, allowed) {
  if (!isObject(value) || Object.keys(value).some((key) => !allowed.has(key))) {
    fail("UNKNOWN_FIELD");
  }
}

export function assertLicensing(licensing) {
  if (!isObject(licensing)) {
    fail("LICENSING_AMBIGUOUS");
  }
  const common = ["schema_version", "state"];
  let allowed;
  if (licensing.state === "fixture") {
    allowed = new Set([...common, "fixture_id"]);
    if (
      typeof licensing.fixture_id !== "string" ||
      Object.hasOwn(licensing, "rights_reference_id") ||
      Object.hasOwn(licensing, "restrictions")
    ) {
      fail("LICENSING_AMBIGUOUS");
    }
  } else if (licensing.state === "licensed") {
    allowed = new Set([...common, "rights_reference_id"]);
    if (
      typeof licensing.rights_reference_id !== "string" ||
      Object.hasOwn(licensing, "fixture_id") ||
      Object.hasOwn(licensing, "restrictions")
    ) {
      fail("LICENSING_AMBIGUOUS");
    }
  } else if (licensing.state === "restricted") {
    allowed = new Set([...common, "rights_reference_id", "restrictions"]);
    if (
      typeof licensing.rights_reference_id !== "string" ||
      !Array.isArray(licensing.restrictions) ||
      licensing.restrictions.length === 0 ||
      Object.hasOwn(licensing, "fixture_id")
    ) {
      fail("LICENSING_AMBIGUOUS");
    }
  } else {
    fail("LICENSING_AMBIGUOUS");
  }
  assertAllowedFields(licensing, allowed);
  if (licensing.schema_version !== "1.0.0") {
    fail("SCHEMA_INVALID");
  }
}

export function assertFindingShape(finding) {
  assertAllowedFields(finding, FINDING_FIELDS);
  if (!PROVIDER_BATCH_FINDING_CODES.includes(finding.code)) {
    fail("SCHEMA_INVALID");
  }
  if (!new Set(["info", "warning", "error"]).has(finding.severity)) {
    fail("SCHEMA_INVALID");
  }
  if (!new Set(["batch", "instrument", "bar"]).has(finding.scope)) {
    fail("SCHEMA_INVALID");
  }
  if (finding.scope === "batch") {
    if (finding.instrument !== undefined || finding.observed_at !== undefined) {
      fail("STATE_INVALID");
    }
    return;
  }
  assertCanonicalInstrument(finding.instrument);
  if (finding.scope === "bar") {
    timestamp(finding.observed_at, true);
  } else if (finding.observed_at !== undefined) {
    fail("STATE_INVALID");
  }
}

export function compareProviderBatchFindings(left, right) {
  const codeComparison =
    (CODE_PRIORITY.get(left.code) ?? Number.MAX_SAFE_INTEGER) -
    (CODE_PRIORITY.get(right.code) ?? Number.MAX_SAFE_INTEGER);
  if (codeComparison !== 0) {
    return codeComparison;
  }
  const instrumentComparison =
    (INSTRUMENT_PRIORITY.get(left.instrument) ?? -1) -
    (INSTRUMENT_PRIORITY.get(right.instrument) ?? -1);
  if (instrumentComparison !== 0) {
    return instrumentComparison;
  }
  return (left.observed_at ?? "").localeCompare(right.observed_at ?? "");
}

export function requireFinding(findings, code, instrument, observedAt) {
  if (
    !findings.some(
      (finding) =>
        finding.code === code &&
        (instrument === undefined || finding.instrument === instrument) &&
        (observedAt === undefined || finding.observed_at === observedAt),
    )
  ) {
    fail(code);
  }
}
