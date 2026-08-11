import { describe, expect, it } from "vitest";

import { parseInstrumentCatalog } from "./catalog-data";
import { FX_INSTRUMENT_CATALOG } from "../../../../../../contracts/generated/typescript/contracts";

function catalogFixture(): Record<string, unknown> {
  return structuredClone(FX_INSTRUMENT_CATALOG);
}

function instruments(catalog: Record<string, unknown>): Record<string, unknown>[] {
  return catalog.instruments as Record<string, unknown>[];
}

function instrument(catalog: Record<string, unknown>, index = 0): Record<string, unknown> {
  const value = instruments(catalog)[index];
  if (!value) {
    throw new RangeError(`Missing test instrument at index ${String(index)}`);
  }
  return value;
}

describe("parseInstrumentCatalog", () => {
  it("accepts the canonical generated catalog", () => {
    expect(parseInstrumentCatalog(catalogFixture())).toEqual(FX_INSTRUMENT_CATALOG);
  });

  it("rejects unsupported versions and unexpected fields", () => {
    const version = catalogFixture();
    version.schema_version = "2.0.0";
    expect(() => parseInstrumentCatalog(version)).toThrow("versions are not supported");

    const extra = catalogFixture();
    extra.provider_payload = {};
    expect(() => parseInstrumentCatalog(extra)).toThrow("unexpected or missing fields");
  });

  it("rejects an empty or incomplete instrument universe", () => {
    const empty = catalogFixture();
    empty.instruments = [];
    expect(() => parseInstrumentCatalog(empty)).toThrow("exactly 28 entries");
  });

  it("rejects non-canonical symbols and identifiers", () => {
    const symbol = catalogFixture();
    instrument(symbol).symbol = "EUR/XYZ";
    expect(() => parseInstrumentCatalog(symbol)).toThrow("symbol is not supported");

    const id = catalogFixture();
    instrument(id).id = "fx:wrong-id";
    expect(() => parseInstrumentCatalog(id)).toThrow("identifiers do not match");
  });

  it("rejects unknown availability states and reasons", () => {
    const state = catalogFixture();
    instrument(state).availability = { state: "live" };
    expect(() => parseInstrumentCatalog(state)).toThrow("state is not supported");

    const reason = catalogFixture();
    instrument(reason).availability = { state: "unavailable", reason: "vendor_payload" };
    expect(() => parseInstrumentCatalog(reason)).toThrow("reason is not supported");
  });

  it("rejects duplicate instruments and broken policy references", () => {
    const duplicate = catalogFixture();
    const duplicateInstruments = instruments(duplicate);
    duplicateInstruments[1] = structuredClone(instrument(duplicate));
    expect(() => parseInstrumentCatalog(duplicate)).toThrow("instrument ids must be unique");

    const policy = catalogFixture();
    instrument(policy).freshness_policy_id = "freshness:unknown";
    expect(() => parseInstrumentCatalog(policy)).toThrow("freshness_policy_id is not supported");
  });

  it("rejects malformed currencies and freshness policies", () => {
    const currency = catalogFixture();
    const currencies = currency.currencies as Record<string, unknown>[];
    const firstCurrency = currencies[0];
    if (!firstCurrency) {
      throw new RangeError("Missing test currency");
    }
    firstCurrency.display_name = "";
    expect(() => parseInstrumentCatalog(currency)).toThrow("must be a non-empty string");

    const policy = catalogFixture();
    const policies = policy.freshness_policies as Record<string, unknown>[];
    const firstPolicy = policies[0];
    if (!firstPolicy) {
      throw new RangeError("Missing test policy");
    }
    firstPolicy.fresh_max_age_seconds = 121;
    expect(() => parseInstrumentCatalog(policy)).toThrow("supported policy");
  });
});
