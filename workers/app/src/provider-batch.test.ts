import { describe, expect, it, vi } from "vitest";
import type {
  NormalizedProviderBatch,
  ProviderBatchFindingCode,
} from "../../../contracts/generated/typescript/contracts";
import { PROVIDER_BATCH_FINDING_CODES } from "../../../contracts/generated/typescript/contracts";
import complete from "../../../fixtures/provider/v1/normalized-batch-complete.json";
import marketClosed from "../../../fixtures/provider/v1/normalized-batch-market-closed.json";
import partial from "../../../fixtures/provider/v1/normalized-batch-partial.json";
import quarantined from "../../../fixtures/provider/v1/normalized-batch-quarantined.json";
import stale from "../../../fixtures/provider/v1/normalized-batch-stale.json";
import syntheticFixture from "../../../fixtures/provider/v1/synthetic-provider-batch.json";
import unavailable from "../../../fixtures/provider/v1/normalized-batch-unavailable.json";
import {
  ProviderBatchAdapterError,
  SyntheticFxProviderBatchAdapter,
  type ProviderBatchNormalizationContext,
} from "./provider-batch";

interface FixtureOperation {
  operation:
    "add" | "replace" | "remove" | "keep_bars" | "duplicate_bar" | "swap_bars" | "repeat_bar";
  path?: string;
  value?: unknown;
  count?: number;
  index?: number;
  left?: number;
  right?: number;
}

interface FixtureCase {
  id: string;
  context: string;
  operations: FixtureOperation[];
  expected_fixture?: string;
  expected_validation?: "quarantined";
  expected_code?: ProviderBatchFindingCode;
}

interface SyntheticFixture {
  base_input: Record<string, unknown>;
  contexts: Record<string, ProviderBatchNormalizationContext>;
  cases: FixtureCase[];
}

const fixture = syntheticFixture as unknown as SyntheticFixture;
const adapter = new SyntheticFxProviderBatchAdapter();
const expectedFixtures: Record<string, NormalizedProviderBatch> = {
  "fixtures/provider/v1/normalized-batch-complete.json": complete as NormalizedProviderBatch,
  "fixtures/provider/v1/normalized-batch-partial.json": partial as NormalizedProviderBatch,
  "fixtures/provider/v1/normalized-batch-stale.json": stale as NormalizedProviderBatch,
  "fixtures/provider/v1/normalized-batch-unavailable.json": unavailable as NormalizedProviderBatch,
  "fixtures/provider/v1/normalized-batch-market-closed.json":
    marketClosed as NormalizedProviderBatch,
  "fixtures/provider/v1/normalized-batch-quarantined.json": quarantined as NormalizedProviderBatch,
};

function bars(input: Record<string, unknown>): unknown[] {
  if (!Array.isArray(input.bars)) {
    throw new Error("Synthetic test input must contain bars");
  }
  return input.bars;
}

function pointerTarget(
  input: Record<string, unknown>,
  pointer: string,
): {
  parent: Record<string, unknown> | unknown[];
  key: string;
} {
  const segments = pointer
    .split("/")
    .slice(1)
    .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"));
  const key = segments.pop();
  if (key === undefined) {
    throw new Error("Fixture operation requires a pointer key");
  }
  let parent: unknown = input;
  for (const segment of segments) {
    if (Array.isArray(parent)) {
      parent = parent[Number(segment)];
    } else if (typeof parent === "object" && parent !== null) {
      parent = (parent as Record<string, unknown>)[segment];
    } else {
      throw new Error("Fixture operation pointer does not resolve");
    }
  }
  if (!Array.isArray(parent) && (typeof parent !== "object" || parent === null)) {
    throw new Error("Fixture operation pointer parent is not mutable");
  }
  return { parent: parent as Record<string, unknown> | unknown[], key };
}

function applyOperation(input: Record<string, unknown>, operation: FixtureOperation): void {
  if (
    operation.operation === "add" ||
    operation.operation === "replace" ||
    operation.operation === "remove"
  ) {
    if (operation.path === undefined) {
      throw new Error("Fixture pointer operation requires a path");
    }
    const { parent, key } = pointerTarget(input, operation.path);
    if (operation.operation === "remove") {
      if (Array.isArray(parent)) {
        parent.splice(Number(key), 1);
      } else {
        Reflect.deleteProperty(parent, key);
      }
    } else if (Array.isArray(parent)) {
      parent[Number(key)] = structuredClone(operation.value);
    } else {
      parent[key] = structuredClone(operation.value);
    }
    return;
  }

  const inputBars = bars(input);
  if (operation.operation === "keep_bars") {
    if (operation.count === undefined) {
      throw new Error("keep_bars requires a count");
    }
    input.bars = inputBars.slice(0, operation.count);
  } else if (operation.operation === "duplicate_bar") {
    inputBars.push(structuredClone(inputBars[operation.index ?? -1]));
  } else if (operation.operation === "swap_bars") {
    const left = operation.left ?? -1;
    const right = operation.right ?? -1;
    [inputBars[left], inputBars[right]] = [inputBars[right], inputBars[left]];
  } else {
    if (operation.count === undefined) {
      throw new Error("repeat_bar requires a count");
    }
    const source = inputBars[operation.index ?? -1];
    input.bars = Array.from({ length: operation.count }, () => structuredClone(source));
  }
}

function inputFor(definition: FixtureCase): Record<string, unknown> {
  const input = structuredClone(fixture.base_input);
  definition.operations.forEach((operation) => {
    applyOperation(input, operation);
  });
  return input;
}

function contextFor(definition: FixtureCase): ProviderBatchNormalizationContext {
  const context = fixture.contexts[definition.context];
  if (context === undefined) {
    throw new Error("Fixture case references an absent context");
  }
  return structuredClone(context);
}

describe("SyntheticFxProviderBatchAdapter", () => {
  it("reproduces every normalized licensed-safe state fixture", () => {
    for (const definition of fixture.cases.filter(
      (entry): entry is FixtureCase & { expected_fixture: string } =>
        entry.expected_fixture !== undefined,
    )) {
      const expected = expectedFixtures[definition.expected_fixture];
      expect(expected, definition.id).toBeDefined();
      expect(adapter.normalize(inputFor(definition), contextFor(definition))).toEqual(expected);
    }
  });

  it("produces byte-stable output and canonical series ordering", () => {
    const definition = fixture.cases.find((entry) => entry.id === "complete");
    if (definition === undefined) {
      throw new Error("Complete fixture case is required");
    }
    const input = inputFor(definition);
    const context = contextFor(definition);
    const first = adapter.normalize(structuredClone(input), structuredClone(context));
    const second = adapter.normalize(structuredClone(input), structuredClone(context));
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));

    const expanded = adapter.normalize(input, {
      ...context,
      expectedInstruments: ["GBP/USD", "EUR/USD"],
    });
    expect(expanded.expected_instruments).toEqual(["EUR/USD", "GBP/USD"]);
    expect(expanded.instruments.map((series) => series.instrument)).toEqual(["EUR/USD", "GBP/USD"]);
  });

  it("returns distinct safe dispositions for adversarial provider input", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const definition of fixture.cases.filter(
      (entry): entry is FixtureCase & { expected_code: ProviderBatchFindingCode } =>
        entry.expected_code !== undefined,
    )) {
      const result = adapter.normalize(inputFor(definition), contextFor(definition));
      const expectedValidation = definition.expected_validation ?? "rejected";
      expect(result.validation, definition.id).toBe(expectedValidation);
      if (expectedValidation === "rejected") {
        expect(result.instruments, definition.id).toEqual([]);
      } else {
        expect(result.licensing.state, definition.id).toBe("restricted");
        expect(
          result.instruments.every((series) => series.bars.length === 0),
          definition.id,
        ).toBe(true);
      }
      const expectedCodes: ProviderBatchFindingCode[] =
        expectedValidation === "rejected"
          ? [definition.expected_code]
          : ["LICENSING_RESTRICTED", definition.expected_code, "SOURCE_UNAVAILABLE"];
      expectedCodes.sort(
        (left, right) =>
          PROVIDER_BATCH_FINDING_CODES.indexOf(left) - PROVIDER_BATCH_FINDING_CODES.indexOf(right),
      );
      expect(
        result.findings.map((entry) => entry.code),
        definition.id,
      ).toEqual(expectedCodes);
      expect(JSON.stringify(result), definition.id).not.toContain("secret-provider-payload");
    }
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    error.mockRestore();
    warn.mockRestore();
  });

  it("preserves a valid provider timestamp when later bar validation rejects the batch", () => {
    const definition = fixture.cases.find((entry) => entry.id === "complete");
    if (definition === undefined) {
      throw new Error("Complete fixture case is required");
    }
    const input = inputFor(definition);
    const inputBars = bars(input);
    const firstBar = inputBars[0];
    if (typeof firstBar !== "object" || firstBar === null) {
      throw new Error("Complete fixture requires a first bar");
    }
    (firstBar as Record<string, unknown>).high = "1.00000";

    const result = adapter.normalize(input, contextFor(definition));

    expect(result.validation).toBe("rejected");
    expect(result.findings.map((entry) => entry.code)).toEqual(["OHLC_INVALID"]);
    expect(result.source.provider_at).toBe(input.provider_at);
  });

  it("orders late, gap, and aggregate findings deterministically", () => {
    const definition = fixture.cases.find((entry) => entry.id === "partial");
    if (definition === undefined) {
      throw new Error("Partial fixture case is required");
    }
    const input = inputFor(definition);
    const inputBars = bars(input);
    const firstBar = inputBars[0];
    if (typeof firstBar !== "object" || firstBar === null) {
      throw new Error("Partial fixture requires a first bar");
    }
    (firstBar as Record<string, unknown>).published_at = "2026-08-12T08:03:05.000Z";
    const result = adapter.normalize(input, contextFor(definition));
    expect(result.validation).toBe("accepted");
    expect(result.findings.map((entry) => entry.code)).toEqual([
      "LATE_BAR",
      "BAR_GAP",
      "PARTIAL_BATCH",
    ]);
  });

  it("preserves explicit licensed provenance and derives delayed freshness", () => {
    const definition = fixture.cases.find((entry) => entry.id === "complete");
    if (definition === undefined) {
      throw new Error("Complete fixture case is required");
    }
    const input = inputFor(definition);
    input.licensing = "licensed";
    const result = adapter.normalize(input, {
      ...contextFor(definition),
      normalizedAt: "2026-08-12T08:10:00.000Z",
    });
    expect(result.licensing).toEqual({
      schema_version: "1.0.0",
      state: "licensed",
      rights_reference_id: "rights:opaque:approved-v1",
    });
    expect(result.source.source_id).toBe("source:approved:opaque-fx-v1");
    expect(result.freshness).toBe("delayed");
    expect(result.instruments[0]?.freshness).toBe("delayed");
  });

  it("throws only a stable code for invalid trusted normalization context", () => {
    const definition = fixture.cases.find((entry) => entry.id === "complete");
    if (definition === undefined) {
      throw new Error("Complete fixture case is required");
    }
    const invalidContext = {
      ...contextFor(definition),
      batchKey: "secret provider identifier must not escape",
    };
    expect(() => adapter.normalize(inputFor(definition), invalidContext)).toThrow(
      new ProviderBatchAdapterError("NORMALIZATION_CONTEXT_INVALID"),
    );
    try {
      adapter.normalize(inputFor(definition), invalidContext);
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderBatchAdapterError);
      expect(String(error)).not.toContain("secret provider identifier");
    }
  });
});
