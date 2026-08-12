import { validateProviderBatchSeries } from "./provider-batch-series.mjs";
import {
  ROOT_FIELDS,
  SOURCE_FIELDS,
  assertAllowedFields,
  assertFindingShape,
  assertLicensing,
  compareProviderBatchFindings,
  requireFinding,
} from "./provider-batch-structure.mjs";
import {
  INSTRUMENT_PRIORITY,
  ONE_MINUTE_MS,
  PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT,
  PROVIDER_BATCH_MAX_INSTRUMENTS,
  assertCanonicalInstrument,
  expectedBarTimes,
  fail,
  timestamp,
} from "./provider-batch-values.mjs";

export {
  PROVIDER_BATCH_FINDING_CODES,
  PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT,
  PROVIDER_BATCH_MAX_INSTRUMENTS,
  ProviderBatchValidationError,
} from "./provider-batch-values.mjs";
export { compareProviderBatchFindings } from "./provider-batch-structure.mjs";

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

function aggregateSeriesState(derivedSeries) {
  const availability = derivedSeries.some((series) => series.availability === "available")
    ? "available"
    : derivedSeries.every((series) => series.availability === "market_closed")
      ? "market_closed"
      : "unavailable";
  const completeness = derivedSeries.every((series) => series.completeness === "complete")
    ? "complete"
    : derivedSeries.every((series) => series.completeness === "empty")
      ? "empty"
      : "partial";
  const freshness = derivedSeries.some((series) => series.freshness === "stale")
    ? "stale"
    : derivedSeries.some((series) => series.freshness === "delayed")
      ? "delayed"
      : derivedSeries.some((series) => series.freshness === "fresh")
        ? "fresh"
        : "not_applicable";
  return { availability, completeness, freshness };
}

function validateAggregateState(batch, aggregate) {
  if (
    batch.availability !== aggregate.availability ||
    batch.completeness !== aggregate.completeness ||
    batch.freshness !== aggregate.freshness
  ) {
    fail("STATE_INVALID");
  }
  if (aggregate.completeness === "partial") {
    requireFinding(batch.findings, "PARTIAL_BATCH");
  }
  if (aggregate.freshness === "stale") {
    requireFinding(batch.findings, "STALE_BATCH");
  }
  if (aggregate.availability === "market_closed") {
    requireFinding(batch.findings, "MARKET_CLOSED");
  }
  if (aggregate.availability === "unavailable") {
    requireFinding(batch.findings, "SOURCE_UNAVAILABLE");
  }
}

function validateDisposition(batch) {
  const hasError = batch.findings.some((finding) => finding.severity === "error");
  if (batch.licensing.state === "restricted") {
    requireFinding(batch.findings, "LICENSING_RESTRICTED");
    if (batch.validation !== "quarantined" || !hasError) {
      fail("STATE_INVALID");
    }
  } else if (
    (batch.validation === "accepted" && hasError) ||
    (batch.validation === "quarantined" && !hasError)
  ) {
    fail("STATE_INVALID");
  }
}

export function validateProviderBatchSemantics(batch) {
  validateSourceAndBounds(batch);
  const timeline = validateTimeline(batch);
  const expectedSet = validateExpectedInstruments(batch.expected_instruments);
  validateFindings(batch.findings);

  if (batch.validation === "rejected") {
    if (
      batch.instruments.length !== 0 ||
      !batch.findings.some((finding) => finding.severity === "error")
    ) {
      fail("STATE_INVALID");
    }
    return batch;
  }

  const expectedTimes = expectedBarTimes(timeline.windowStart, timeline.windowEnd);
  const seenSeries = new Set();
  const derivedSeries = batch.instruments.map((series) => {
    if (seenSeries.has(series?.instrument)) {
      fail("SYMBOL_INVALID");
    }
    seenSeries.add(series?.instrument);
    return validateProviderBatchSeries({
      series,
      expectedSet,
      expectedTimes,
      findings: batch.findings,
      ...timeline,
    });
  });
  if (
    seenSeries.size !== expectedSet.size ||
    batch.expected_instruments.some(
      (instrument, index) => batch.instruments[index]?.instrument !== instrument,
    )
  ) {
    fail("STATE_INVALID");
  }

  validateAggregateState(batch, aggregateSeriesState(derivedSeries));
  validateDisposition(batch);
  return batch;
}
