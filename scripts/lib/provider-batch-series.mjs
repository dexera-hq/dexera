import { instrumentId } from "./instrument-catalog.mjs";
import { assertBar, isLatePublication } from "./provider-batch-bar.mjs";
import { SERIES_FIELDS, assertAllowedFields, requireFinding } from "./provider-batch-structure.mjs";
import { assertCanonicalInstrument, fail, freshnessAt } from "./provider-batch-values.mjs";

export function validateProviderBatchSeries({
  series,
  expectedSet,
  expectedTimes,
  findings,
  normalizedAt,
  providerAt,
  windowEnd,
  windowStart,
}) {
  assertAllowedFields(series, SERIES_FIELDS);
  assertCanonicalInstrument(series.instrument);
  if (!expectedSet.has(series.instrument)) {
    fail("SYMBOL_INVALID");
  }
  if (series.instrument_id !== instrumentId(series.instrument)) {
    fail("INSTRUMENT_ID_INVALID");
  }
  if (!Array.isArray(series.bars)) {
    fail("SCHEMA_INVALID");
  }

  const barDetails = series.bars.map((bar) =>
    assertBar(bar, series, windowStart, windowEnd, providerAt),
  );
  const observed = new Set();
  for (const detail of barDetails) {
    const key = new Date(detail.observedAt).toISOString();
    if (observed.has(key)) {
      fail("DUPLICATE_BAR");
    }
    observed.add(key);
  }
  for (let index = 1; index < barDetails.length; index += 1) {
    if (barDetails[index - 1].observedAt > barDetails[index].observedAt) {
      fail("OUT_OF_ORDER_BAR");
    }
  }

  const gaps = expectedTimes.filter((value) => !observed.has(value));
  for (const gap of gaps) {
    if (series.availability === "available") {
      requireFinding(findings, "BAR_GAP", series.instrument, gap);
    }
  }
  for (const detail of barDetails) {
    if (isLatePublication(detail)) {
      requireFinding(
        findings,
        "LATE_BAR",
        series.instrument,
        new Date(detail.observedAt).toISOString(),
      );
    }
  }

  let availability;
  let completeness;
  let freshness;
  if (series.bars.length > 0) {
    availability = "available";
    completeness = gaps.length === 0 ? "complete" : "partial";
    freshness = freshnessAt(barDetails.at(-1).intervalEnd, normalizedAt);
  } else {
    availability = series.availability;
    if (!new Set(["market_closed", "unavailable"]).has(availability)) {
      fail("STATE_INVALID");
    }
    completeness = "empty";
    freshness = "not_applicable";
  }
  if (
    series.availability !== availability ||
    series.completeness !== completeness ||
    series.freshness !== freshness
  ) {
    fail("STATE_INVALID");
  }
  return { availability, completeness, freshness };
}
