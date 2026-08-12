import { validateProviderBatchEnvelope } from "./provider-batch-envelope.mjs";
import { validateProviderBatchSeries } from "./provider-batch-series.mjs";
import {
  aggregateProviderBatchSeriesState,
  validateProviderBatchAggregateState,
  validateProviderBatchDisposition,
  validateRejectedProviderBatch,
} from "./provider-batch-state.mjs";
import { expectedBarTimes, fail } from "./provider-batch-values.mjs";

export {
  PROVIDER_BATCH_FINDING_CODES,
  PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT,
  PROVIDER_BATCH_MAX_INSTRUMENTS,
  ProviderBatchValidationError,
} from "./provider-batch-values.mjs";
export { compareProviderBatchFindings } from "./provider-batch-structure.mjs";

export function validateProviderBatchSemantics(batch) {
  const { expectedSet, timeline } = validateProviderBatchEnvelope(batch);

  if (batch.validation === "rejected") {
    validateRejectedProviderBatch(batch);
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

  validateProviderBatchAggregateState(batch, aggregateProviderBatchSeriesState(derivedSeries));
  validateProviderBatchDisposition(batch);
  return batch;
}
