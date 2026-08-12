import { describe, expect, it } from "vitest";

import { parseProviderBatchValidationReceipt } from "./batch-receipt-data";
import validationReceipt from "../../../../../../fixtures/provider/v1/provider-batch-validation-receipt.json";

function receiptFixture(): Record<string, unknown> {
  return structuredClone(validationReceipt);
}

function counts(receipt: Record<string, unknown>): Record<string, unknown> {
  return receipt.counts as Record<string, unknown>;
}

describe("parseProviderBatchValidationReceipt", () => {
  it("accepts the canonical validation receipt", () => {
    expect(parseProviderBatchValidationReceipt(receiptFixture())).toEqual(validationReceipt);
  });

  it("rejects malformed roots, unsupported versions, and extra fields", () => {
    expect(() => parseProviderBatchValidationReceipt(null)).toThrow("root must be an object");

    const version = receiptFixture();
    version.schema_version = "2.0.0";
    expect(() => parseProviderBatchValidationReceipt(version)).toThrow(
      "schema_version is not supported",
    );

    const extra = receiptFixture();
    extra.provider_payload = {};
    expect(() => parseProviderBatchValidationReceipt(extra)).toThrow(
      "unexpected or missing fields",
    );
  });

  it("rejects invalid and disordered timestamps", () => {
    const invalid = receiptFixture();
    invalid.window_start = "2026-08-12T08:00:00Z";
    expect(() => parseProviderBatchValidationReceipt(invalid)).toThrow("canonical UTC timestamp");

    const disordered = receiptFixture();
    disordered.window_end = "2026-08-12T08:04:00.000Z";
    expect(() => parseProviderBatchValidationReceipt(disordered)).toThrow(
      "time window must be ordered",
    );
  });

  it("rejects unsupported states and invalid counts", () => {
    const state = receiptFixture();
    state.freshness = "current";
    expect(() => parseProviderBatchValidationReceipt(state)).toThrow("freshness is not supported");

    const count = receiptFixture();
    counts(count).expected_instruments = 0;
    expect(() => parseProviderBatchValidationReceipt(count)).toThrow("counts.expected_instruments");
  });

  it("rejects duplicate identifiers and finding codes", () => {
    const identifiers = receiptFixture();
    identifiers.instrument_ids = ["fx:eur-usd", "fx:eur-usd"];
    counts(identifiers).covered_instruments = 2;
    counts(identifiers).expected_instruments = 2;
    expect(() => parseProviderBatchValidationReceipt(identifiers)).toThrow(
      "instrument_ids must be unique",
    );

    const findings = receiptFixture();
    findings.finding_codes = ["BAR_GAP", "BAR_GAP"];
    counts(findings).findings = 2;
    expect(() => parseProviderBatchValidationReceipt(findings)).toThrow(
      "finding_codes must be unique",
    );
  });

  it("rejects counts that disagree with summarized identifiers or findings", () => {
    const coverage = receiptFixture();
    counts(coverage).covered_instruments = 0;
    expect(() => parseProviderBatchValidationReceipt(coverage)).toThrow(
      "covered instrument count is inconsistent",
    );

    const findings = receiptFixture();
    findings.finding_codes = ["PARTIAL_BATCH"];
    expect(() => parseProviderBatchValidationReceipt(findings)).toThrow(
      "finding count is inconsistent",
    );

    const missingFindingCodes = receiptFixture();
    counts(missingFindingCodes).findings = 1;
    expect(() => parseProviderBatchValidationReceipt(missingFindingCodes)).toThrow(
      "finding count is inconsistent",
    );
  });
});
