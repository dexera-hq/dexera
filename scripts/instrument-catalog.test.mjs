import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import {
  APPROVED_FX_SYMBOLS,
  InstrumentCatalogValidationError,
  currencyId,
  instrumentId,
  validateInstrumentCatalogSemantics,
} from "./lib/instrument-catalog.mjs";

const fixture = JSON.parse(
  await readFile("fixtures/catalog/v1/fx-instrument-catalog.json", "utf8"),
);
const schema = JSON.parse(
  await readFile("contracts/json-schema/v1/instrument-catalog.schema.json", "utf8"),
);
const validateSchema = new Ajv2020({ strict: true }).compile(schema);

function clone() {
  return structuredClone(fixture);
}

function expectCode(mutator, code) {
  const candidate = clone();
  mutator(candidate);
  assert.throws(
    () => validateInstrumentCatalogSemantics(candidate),
    (error) =>
      error instanceof InstrumentCatalogValidationError &&
      error.code === code &&
      !error.message.includes(JSON.stringify(candidate)),
  );
}

test("validates the canonical catalog and deterministic identifiers", () => {
  assert.equal(
    validateInstrumentCatalogSemantics(fixture, { requireInitialUnavailable: true }),
    fixture,
  );
  assert.deepEqual(
    fixture.instruments.map((instrument) => instrument.symbol),
    APPROVED_FX_SYMBOLS,
  );
  assert.equal(currencyId("EUR"), "currency:eur");
  assert.equal(instrumentId("EUR/USD"), "fx:eur-usd");
});

test("accepts every modeled availability variant", () => {
  for (const availability of [
    { state: "enabled" },
    { state: "unavailable", reason: "temporarily_unavailable" },
    { state: "intentionally_excluded", reason: "data_quality_not_approved" },
  ]) {
    const candidate = clone();
    candidate.instruments[0].availability = availability;
    assert.equal(validateSchema(candidate), true, JSON.stringify(validateSchema.errors));
    assert.equal(validateInstrumentCatalogSemantics(candidate), candidate);
  }
});

test("rejects invalid, duplicate, reversed, unsupported, and unapproved symbols", () => {
  expectCode((catalog) => {
    catalog.instruments[0].symbol = "aud/CAD";
  }, "SYMBOL_FORMAT");
  expectCode((catalog) => {
    catalog.instruments[1].symbol = catalog.instruments[0].symbol;
  }, "INSTRUMENT_DUPLICATE");
  expectCode((catalog) => {
    catalog.instruments[0].symbol = "CAD/AUD";
  }, "SYMBOL_REVERSED");
  expectCode((catalog) => {
    catalog.instruments[0].symbol = "USD/TRY";
  }, "SYMBOL_UNAPPROVED");
  expectCode((catalog) => {
    catalog.instruments[0].symbol = "EUR/CAD";
  }, "INSTRUMENT_DUPLICATE");
});

test("rejects stale identity, membership, component, policy, and ordering data", () => {
  expectCode((catalog) => {
    catalog.id = "catalog:fx-mvp:v2";
  }, "CATALOG_IDENTITY");
  expectCode((catalog) => {
    catalog.currencies[0].id = "currency:stale";
  }, "CURRENCY_ID");
  expectCode((catalog) => {
    catalog.instruments[0].base_currency = "TRY";
  }, "CURRENCY_MEMBERSHIP");
  expectCode((catalog) => {
    catalog.instruments[0].quote_currency = "CHF";
  }, "SYMBOL_COMPONENTS");
  expectCode((catalog) => {
    catalog.instruments[0].id = "fx:stale-id";
  }, "INSTRUMENT_ID");
  expectCode((catalog) => {
    catalog.instruments[0].freshness_policy_id = "freshness:unknown:v1";
  }, "FRESHNESS_POLICY_REFERENCE");
  expectCode((catalog) => {
    [catalog.instruments[0], catalog.instruments[1]] = [
      catalog.instruments[1],
      catalog.instruments[0],
    ];
  }, "INSTRUMENT_ORDER");
});

test("rejects missing sets and invalid availability reasons", () => {
  expectCode((catalog) => {
    catalog.currencies.pop();
  }, "CURRENCY_SET");
  expectCode((catalog) => {
    catalog.freshness_policies = [];
  }, "FRESHNESS_POLICY_SET");
  expectCode((catalog) => {
    catalog.instruments[0].availability = { state: "enabled", reason: "not_allowed" };
  }, "AVAILABILITY_REASON");
  expectCode((catalog) => {
    catalog.instruments[0].availability = { state: "unavailable" };
  }, "AVAILABILITY_REASON");
  expectCode((catalog) => {
    catalog.instruments[0].availability = { state: "intentionally_excluded" };
  }, "AVAILABILITY_REASON");
});
