import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type {
  NormalizedProviderBatch,
  ProviderBatchValidationReceipt,
} from "../../../contracts/generated/typescript/contracts";
import expectedReceipt from "../../../fixtures/provider/v1/provider-batch-validation-receipt.json";
import partialBatch from "../../../fixtures/provider/v1/normalized-batch-partial.json";
import syntheticFixture from "../../../fixtures/provider/v1/synthetic-provider-batch.json";
import { createProviderBatchValidationReceipt } from "./batch-validation";
import { handleRequest } from "./index";
import type { ProviderBatchAdapter, ProviderBatchNormalizationContext } from "./provider-batch";

const REQUEST_ID = "00000000-0000-4000-8000-000000000000";
const SECRET = "secret-provider-payload https://vendor.invalid account-id=production-resource";

interface SyntheticFixture {
  base_input: Record<string, unknown>;
  contexts: Record<string, ProviderBatchNormalizationContext>;
}

const fixture = syntheticFixture as unknown as SyntheticFixture;

function completeInput(): Record<string, unknown> {
  return structuredClone(fixture.base_input);
}

function completeContext(): ProviderBatchNormalizationContext {
  const context = fixture.contexts.complete;
  if (context === undefined) {
    throw new Error("Complete provider fixture context is required");
  }
  return structuredClone(context);
}

function inputProvider(input: unknown) {
  return () => ({ input: structuredClone(input), context: completeContext() });
}

async function validationResponse(input: unknown): Promise<Response> {
  return handleRequest(new Request("https://dexera.local/api/v1/batch-validation"), env, {
    requestId: () => REQUEST_ID,
    providerBatchInput: inputProvider(input),
  });
}

describe("batch-validation route", () => {
  it("returns the licensed-safe complete receipt with stable bytes and safe headers", async () => {
    const first = await handleRequest(
      new Request("https://dexera.local/api/v1/batch-validation"),
      env,
      { requestId: () => REQUEST_ID },
    );
    const trailingSlash = await handleRequest(
      new Request("https://dexera.local/api/v1/batch-validation/"),
      env,
      { requestId: () => REQUEST_ID },
    );

    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(first.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(first.headers.get("x-content-type-options")).toBe("nosniff");
    const firstBody = await first.text();
    expect(firstBody).toBe(JSON.stringify(expectedReceipt));
    await expect(trailingSlash.text()).resolves.toBe(firstBody);
    expect(firstBody).not.toContain("provider_at");
    expect(firstBody).not.toContain("price_basis");
    expect(firstBody).not.toContain("fixture_id");
    expect(firstBody).not.toContain("rights_reference_id");
  });

  it("summarizes partial coverage and orders unique finding codes deterministically", async () => {
    const input = completeInput();
    const bars = input.bars;
    if (!Array.isArray(bars)) {
      throw new Error("Complete provider fixture bars are required");
    }
    bars.splice(1, 1);

    const first = await validationResponse(input);
    const second = await validationResponse(input);
    expect(first.status).toBe(200);
    const firstBody = await first.text();
    await expect(second.text()).resolves.toBe(firstBody);
    expect(JSON.parse(firstBody)).toMatchObject({
      validation: "accepted",
      completeness: "partial",
      freshness: "fresh",
      counts: {
        expected_instruments: 1,
        covered_instruments: 1,
        normalized_bars: 2,
        findings: 2,
      },
      instrument_ids: ["fx:eur-usd"],
      finding_codes: ["BAR_GAP", "PARTIAL_BATCH"],
    });

    const shuffled = structuredClone(partialBatch) as NormalizedProviderBatch;
    const aggregateFinding = shuffled.findings[1];
    const gapFinding = shuffled.findings[0];
    if (aggregateFinding === undefined || gapFinding === undefined) {
      throw new Error("Partial normalized fixture findings are required");
    }
    shuffled.findings = [aggregateFinding, gapFinding, gapFinding];
    expect(createProviderBatchValidationReceipt(shuffled, REQUEST_ID).finding_codes).toEqual([
      "BAR_GAP",
      "PARTIAL_BATCH",
    ]);
  });

  it("returns rejected and oversized input as inspectable safe receipts", async () => {
    const rejected = completeInput();
    rejected.vendor_payload = SECRET;

    const oversized = completeInput();
    const bars: unknown = oversized.bars;
    if (!Array.isArray(bars) || bars[0] === undefined) {
      throw new Error("Complete provider fixture bars are required");
    }
    const firstBar: unknown = bars[0];
    oversized.bars = Array.from({ length: 1441 }, () => structuredClone(firstBar));

    for (const [input, code] of [
      [rejected, "UNKNOWN_FIELD"],
      [oversized, "BATCH_OVERSIZED"],
    ] as const) {
      const response = await validationResponse(input);
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).not.toContain(SECRET);
      expect(JSON.parse(body)).toMatchObject({
        validation: "rejected",
        availability: "unavailable",
        completeness: "empty",
        freshness: "not_applicable",
        counts: {
          expected_instruments: 1,
          covered_instruments: 0,
          normalized_bars: 0,
          findings: 1,
        },
        instrument_ids: [],
        finding_codes: [code],
      });
    }
  });

  it("rejects unsupported methods before reading input or invoking the adapter", async () => {
    const providerBatchInput = vi.fn(() => ({
      input: completeInput(),
      context: completeContext(),
    }));
    const normalize = vi.fn<ProviderBatchAdapter["normalize"]>();
    const providerBatchAdapter: ProviderBatchAdapter = { normalize };
    const response = await handleRequest(
      new Request("https://dexera.local/api/v1/batch-validation", {
        method: "POST",
        body: SECRET,
      }),
      env,
      {
        requestId: () => REQUEST_ID,
        providerBatchInput,
        providerBatchAdapter,
      },
    );

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
    expect(providerBatchInput).not.toHaveBeenCalled();
    expect(normalize).not.toHaveBeenCalled();
    const body = await response.text();
    expect(body).not.toContain(SECRET);
    expect(JSON.parse(body)).toEqual({
      schema_version: "1.0.0",
      code: "method_not_allowed",
      message: "The batch-validation endpoint only accepts GET requests.",
      request_id: REQUEST_ID,
      details: {},
    });
  });

  it("maps source, adapter, and projection failures to one secret-safe internal error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failures: {
      providerBatchInput: () => { input: unknown; context: ProviderBatchNormalizationContext };
      providerBatchAdapter?: ProviderBatchAdapter;
    }[] = [
      {
        providerBatchInput: () => {
          throw new Error(SECRET);
        },
      },
      {
        providerBatchInput: inputProvider(completeInput()),
        providerBatchAdapter: {
          normalize() {
            throw new Error(SECRET);
          },
        },
      },
      {
        providerBatchInput: inputProvider(completeInput()),
        providerBatchAdapter: {
          normalize() {
            return Object.defineProperty({}, "instruments", {
              get() {
                throw new Error(SECRET);
              },
            }) as NormalizedProviderBatch;
          },
        },
      },
    ];

    for (const services of failures) {
      const response = await handleRequest(
        new Request("https://dexera.local/api/v1/batch-validation"),
        env,
        { requestId: () => REQUEST_ID, ...services },
      );
      expect(response.status).toBe(500);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = await response.text();
      expect(body).not.toContain(SECRET);
      expect(JSON.parse(body)).toEqual({
        schema_version: "1.0.0",
        code: "batch_validation_failed",
        message: "The provider batch could not be validated.",
        request_id: REQUEST_ID,
        details: {},
      });
    }
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    error.mockRestore();
    warn.mockRestore();
  });

  it("uses a single request-scoped correlation ID for a successful receipt", async () => {
    const requestId = vi.fn(() => REQUEST_ID);
    const response = await handleRequest(
      new Request("https://dexera.local/api/v1/batch-validation"),
      env,
      { requestId },
    );
    expect(requestId).toHaveBeenCalledTimes(1);
    await expect(response.json()).resolves.toMatchObject({ correlation_id: REQUEST_ID });
  });

  it("keeps the receipt fixture assignable to its generated contract", () => {
    const receipt: ProviderBatchValidationReceipt =
      expectedReceipt as ProviderBatchValidationReceipt;
    expect(receipt.schema_version).toBe("1.0.0");
  });
});
