import { requireFinding } from "./provider-batch-structure.mjs";
import { fail } from "./provider-batch-values.mjs";

export function aggregateProviderBatchSeriesState(derivedSeries) {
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

export function validateProviderBatchAggregateState(batch, aggregate) {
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

export function validateProviderBatchDisposition(batch) {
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

export function validateRejectedProviderBatch(batch) {
  if (
    batch.instruments.length !== 0 ||
    batch.availability !== "unavailable" ||
    batch.completeness !== "empty" ||
    batch.freshness !== "not_applicable" ||
    !batch.findings.some((finding) => finding.severity === "error")
  ) {
    fail("STATE_INVALID");
  }
  validateProviderBatchDisposition(batch);
}
