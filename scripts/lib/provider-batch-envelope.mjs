import {
  ROOT_FIELDS,
  SOURCE_FIELDS,
  assertAllowedFields,
  assertFindingShape,
  assertLicensing,
  compareProviderBatchFindings,
} from "./provider-batch-structure.mjs";
import {
  INSTRUMENT_PRIORITY,
  ONE_MINUTE_MS,
  PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT,
  PROVIDER_BATCH_MAX_INSTRUMENTS,
  assertCanonicalInstrument,
  fail,
  timestamp,
} from "./provider-batch-values.mjs";

function validateSourceAndBounds(batch) {
  assertAllowedFields(batch, ROOT_FIELDS);
  if (batch.schema_version !== "1.0.0") {
    fail("SCHEMA_INVALID");
  }
  assertLicensing(batch.licensing);
  assertAllowedFields(batch.source, SOURCE_FIELDS);
  if (batch.source.schema_version !== "1.0.0") {
    fail("SCHEMA_INVALID");
  }
  if (
    (batch.licensing.state === "fixture" && !batch.source.source_id?.startsWith("fixture:")) ||
    (batch.licensing.state !== "fixture" && !batch.source.source_id?.startsWith("source:"))
  ) {
    fail("LICENSING_AMBIGUOUS");
  }
  if (!Array.isArray(batch.expected_instruments) || !Array.isArray(batch.instruments)) {
    fail("SCHEMA_INVALID");
  }
  if (
    batch.expected_instruments.length > PROVIDER_BATCH_MAX_INSTRUMENTS ||
    batch.instruments.length > PROVIDER_BATCH_MAX_INSTRUMENTS ||
    batch.instruments.some(
      (series) =>
        Array.isArray(series?.bars) && series.bars.length > PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT,
    )
  ) {
    fail("BATCH_OVERSIZED");
  }
}

function validateTimeline(batch) {
  const windowStart = timestamp(batch.window_start, true);
  const windowEnd = timestamp(batch.window_end, true);
  const providerAt = timestamp(batch.source.provider_at);
  const receivedAt = timestamp(batch.source.received_at);
  const normalizedAt = timestamp(batch.normalized_at);
  if (
    windowEnd <= windowStart ||
    windowEnd - windowStart > PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT * ONE_MINUTE_MS ||
    providerAt < windowEnd ||
    providerAt > receivedAt ||
    receivedAt > normalizedAt
  ) {
    fail("TIMESTAMP_INVALID");
  }
  return { normalizedAt, providerAt, windowEnd, windowStart };
}

function validateExpectedInstruments(expectedInstruments) {
  const expectedSet = new Set();
  let previousExpectedIndex = -1;
  for (const instrument of expectedInstruments) {
    assertCanonicalInstrument(instrument);
    const index = INSTRUMENT_PRIORITY.get(instrument);
    if (expectedSet.has(instrument) || index <= previousExpectedIndex) {
      fail("SYMBOL_INVALID");
    }
    expectedSet.add(instrument);
    previousExpectedIndex = index;
  }
  if (expectedSet.size === 0) {
    fail("SCHEMA_INVALID");
  }
  return expectedSet;
}

function validateFindings(findings) {
  if (!Array.isArray(findings)) {
    fail("SCHEMA_INVALID");
  }
  findings.forEach(assertFindingShape);
  for (let index = 1; index < findings.length; index += 1) {
    if (compareProviderBatchFindings(findings[index - 1], findings[index]) > 0) {
      fail("STATE_INVALID");
    }
  }
}

export function validateProviderBatchEnvelope(batch) {
  validateSourceAndBounds(batch);
  const timeline = validateTimeline(batch);
  const expectedSet = validateExpectedInstruments(batch.expected_instruments);
  validateFindings(batch.findings);
  return { expectedSet, timeline };
}
