import type {
  NormalizedOneMinuteBar,
  NormalizedProviderBatch,
  ProviderBatchValidationFinding,
} from "../../../contracts/generated/typescript/contracts";
import { SCHEMA_VERSION } from "../../../contracts/generated/typescript/contracts";
import { ProviderBatchAdapterError } from "./provider-batch-types";
import type { ParsedPayload, ValidContext } from "./provider-batch-types";
import {
  DELAYED_MAX_AGE_MS,
  FRESH_MAX_AGE_MS,
  ONE_MINUTE_MS,
  baseBatch,
  compareFindings,
  failInput,
  finding,
  instrumentId,
} from "./provider-batch-values";

function expectedTimes(context: ValidContext): string[] {
  const times: string[] = [];
  for (let time = context.windowStartMs; time < context.windowEndMs; time += ONE_MINUTE_MS) {
    times.push(new Date(time).toISOString());
  }
  return times;
}

function freshnessAt(
  lastObservationEnd: number,
  normalizedAt: number,
): NormalizedProviderBatch["freshness"] {
  const age = normalizedAt - lastObservationEnd;
  if (age < 0) {
    failInput("TIMESTAMP_INVALID");
  }
  return age <= FRESH_MAX_AGE_MS ? "fresh" : age <= DELAYED_MAX_AGE_MS ? "delayed" : "stale";
}

export function normalizeAccepted(
  payload: ParsedPayload,
  context: ValidContext,
): NormalizedProviderBatch {
  const findings: ProviderBatchValidationFinding[] = [];
  const times = expectedTimes(context);
  const instruments: NormalizedProviderBatch["instruments"] = context.expectedInstruments.map(
    (instrument) => {
      const sourceBars = payload.bars.filter((bar) => bar.symbol === instrument);
      if (sourceBars.length === 0) {
        return {
          instrument_id: instrumentId(instrument),
          instrument,
          availability: payload.availability === "market_closed" ? "market_closed" : "unavailable",
          completeness: "empty",
          freshness: "not_applicable",
          bars: [] as NormalizedOneMinuteBar[],
        };
      }

      const observed = new Set(sourceBars.map((bar) => bar.observedAt));
      const gaps = times.filter((time) => !observed.has(time));
      for (const gap of gaps) {
        findings.push(finding("BAR_GAP", "warning", "bar", instrument, gap));
      }
      for (const bar of sourceBars) {
        if (bar.publishedAtMs - (bar.observedAtMs + ONE_MINUTE_MS) > FRESH_MAX_AGE_MS) {
          findings.push(finding("LATE_BAR", "warning", "bar", instrument, bar.observedAt));
        }
      }
      const last = sourceBars.at(-1);
      if (last === undefined) {
        throw new ProviderBatchAdapterError("NORMALIZATION_CONTEXT_INVALID");
      }
      const freshness = freshnessAt(last.observedAtMs + ONE_MINUTE_MS, context.normalizedAtMs);
      const bars: NormalizedOneMinuteBar[] = sourceBars.map((bar) => ({
        id: `bar:${instrumentId(instrument)}:${bar.observedAt}`,
        schema_version: SCHEMA_VERSION,
        instrument_id: instrumentId(instrument),
        instrument,
        interval: "PT1M",
        observed_at: bar.observedAt,
        published_at: bar.publishedAt,
        price_basis: bar.priceBasis,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
      }));
      return {
        instrument_id: instrumentId(instrument),
        instrument,
        availability: "available",
        completeness: gaps.length === 0 ? "complete" : "partial",
        freshness,
        bars,
      };
    },
  );

  const availability = instruments.some((series) => series.availability === "available")
    ? "available"
    : instruments.every((series) => series.availability === "market_closed")
      ? "market_closed"
      : "unavailable";
  const completeness = instruments.every((series) => series.completeness === "complete")
    ? "complete"
    : instruments.every((series) => series.completeness === "empty")
      ? "empty"
      : "partial";
  const freshness = instruments.some((series) => series.freshness === "stale")
    ? "stale"
    : instruments.some((series) => series.freshness === "delayed")
      ? "delayed"
      : instruments.some((series) => series.freshness === "fresh")
        ? "fresh"
        : "not_applicable";

  if (completeness === "partial") {
    findings.push(finding("PARTIAL_BATCH", "warning"));
  }
  if (freshness === "stale") {
    findings.push(finding("STALE_BATCH", "warning"));
  }
  if (availability === "market_closed") {
    findings.push(finding("MARKET_CLOSED", "info"));
  }
  if (availability === "unavailable") {
    findings.push(finding("SOURCE_UNAVAILABLE", "warning"));
  }

  return {
    ...baseBatch(context, payload.licensing, payload.providerAt),
    availability,
    completeness,
    freshness,
    validation: "accepted",
    instruments,
    findings: findings.sort(compareFindings),
  };
}
