import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT,
  PROVIDER_BATCH_MAX_INSTRUMENTS,
  ProviderBatchValidationError,
  compareProviderBatchFindings,
  validateProviderBatchSemantics,
} from "./lib/provider-batch.mjs";

const schemaFiles = [
  "contracts/json-schema/v1/provider-source-reference.schema.json",
  "contracts/json-schema/v1/licensing-state.schema.json",
  "contracts/json-schema/v1/normalized-one-minute-bar.schema.json",
  "contracts/json-schema/v1/provider-batch-validation-finding.schema.json",
  "contracts/json-schema/v1/normalized-provider-batch.schema.json",
];
const validFixtureFiles = [
  "fixtures/provider/v1/normalized-batch-complete.json",
  "fixtures/provider/v1/normalized-batch-partial.json",
  "fixtures/provider/v1/normalized-batch-stale.json",
  "fixtures/provider/v1/normalized-batch-market-closed.json",
  "fixtures/provider/v1/normalized-batch-unavailable.json",
  "fixtures/provider/v1/normalized-batch-quarantined.json",
];

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
addFormats(ajv);
for (const file of schemaFiles) {
  ajv.addSchema(JSON.parse(await readFile(file, "utf8")));
}
const validateSchema = ajv.getSchema(
  "https://dexera.internal/contracts/v1/normalized-provider-batch.schema.json",
);
const completeFixture = JSON.parse(await readFile(validFixtureFiles[0], "utf8"));
const adversarialFixture = JSON.parse(
  await readFile("fixtures/provider/v1/normalized-batch-adversarial.json", "utf8"),
);

function clone(value = completeFixture) {
  return structuredClone(value);
}

function pointerParent(candidate, pointer) {
  const segments = pointer
    .split("/")
    .slice(1)
    .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"));
  const key = segments.pop();
  let parent = candidate;
  for (const segment of segments) {
    parent = parent[segment];
  }
  return { parent, key };
}

function applyCase(definition) {
  const candidate = clone();
  if (definition.operation === "add" || definition.operation === "replace") {
    const { parent, key } = pointerParent(candidate, definition.path);
    parent[key] = definition.value;
  } else if (definition.operation === "remove") {
    const { parent, key } = pointerParent(candidate, definition.path);
    parent.splice(Number(key), 1);
  } else if (definition.operation === "duplicate_bar") {
    candidate.instruments[0].bars.push(clone(candidate.instruments[0].bars[0]));
  } else if (definition.operation === "swap_bars") {
    [candidate.instruments[0].bars[0], candidate.instruments[0].bars[1]] = [
      candidate.instruments[0].bars[1],
      candidate.instruments[0].bars[0],
    ];
  } else if (definition.operation === "repeat_bars") {
    candidate.instruments[0].bars = Array.from({ length: definition.count }, () =>
      clone(candidate.instruments[0].bars[0]),
    );
  } else {
    throw new Error(`Unsupported adversarial fixture operation: ${definition.operation}`);
  }
  return candidate;
}

test("validates complete, partial, stale, market-closed, unavailable, and quarantined batches", async () => {
  assert.ok(validateSchema);
  for (const file of validFixtureFiles) {
    const fixture = JSON.parse(await readFile(file, "utf8"));
    assert.equal(
      validateSchema(fixture),
      true,
      `${file}: ${JSON.stringify(validateSchema.errors)}`,
    );
    assert.equal(validateProviderBatchSemantics(fixture), fixture);
  }
});

test("accepts each price basis, exact mixed-scale decimals, and explicit licensed state", () => {
  for (const priceBasis of ["mid", "bid", "ask"]) {
    const candidate = clone();
    candidate.instruments[0].bars[0].price_basis = priceBasis;
    candidate.instruments[0].bars[0].open = "1.1";
    candidate.instruments[0].bars[0].high = "1.10000";
    candidate.instruments[0].bars[0].low = "1.100";
    candidate.instruments[0].bars[0].close = "1.10";
    candidate.licensing = {
      schema_version: "1.0.0",
      state: "licensed",
      rights_reference_id: "rights:opaque:approved-v1",
    };
    candidate.source.source_id = "source:approved:opaque-fx-v1";
    assert.equal(validateSchema(candidate), true, JSON.stringify(validateSchema.errors));
    assert.equal(validateProviderBatchSemantics(candidate), candidate);
  }
});

test("derives delayed freshness and requires late-publication findings", () => {
  const delayed = clone();
  delayed.normalized_at = "2026-08-12T08:10:00.000Z";
  delayed.freshness = "delayed";
  delayed.instruments[0].freshness = "delayed";
  assert.equal(validateProviderBatchSemantics(delayed), delayed);

  const late = clone();
  late.instruments[0].bars[0].published_at = "2026-08-12T08:03:05.000Z";
  assert.throws(
    () => validateProviderBatchSemantics(late),
    (error) => error instanceof ProviderBatchValidationError && error.code === "LATE_BAR",
  );
  late.findings.push({
    code: "LATE_BAR",
    severity: "warning",
    scope: "bar",
    instrument: "EUR/USD",
    observed_at: "2026-08-12T08:00:00.000Z",
  });
  assert.equal(validateProviderBatchSemantics(late), late);
});

test("accepts an explicit safe rejection receipt without normalized series", async () => {
  const rejected = JSON.parse(await readFile(validFixtureFiles[4], "utf8"));
  rejected.validation = "rejected";
  rejected.instruments = [];
  rejected.findings = [{ code: "SCHEMA_INVALID", severity: "error", scope: "batch" }];
  assert.equal(validateSchema(rejected), true, JSON.stringify(validateSchema.errors));
  assert.equal(validateProviderBatchSemantics(rejected), rejected);

  for (const [field, value] of [
    ["availability", "available"],
    ["completeness", "complete"],
    ["freshness", "fresh"],
  ]) {
    const currentLooking = clone(rejected);
    currentLooking[field] = value;
    assert.throws(
      () => validateProviderBatchSemantics(currentLooking),
      (error) => error instanceof ProviderBatchValidationError && error.code === "STATE_INVALID",
      field,
    );
  }
});

test("findings bound covers the worst-case bounded batch", async () => {
  const schema = JSON.parse(
    await readFile("contracts/json-schema/v1/normalized-provider-batch.schema.json", "utf8"),
  );
  const maximumPerBarFindings =
    PROVIDER_BATCH_MAX_INSTRUMENTS * PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT;
  const maximumBatchFindings = 3;

  assert.ok(schema.properties.findings.maxItems >= maximumPerBarFindings + maximumBatchFindings);
});

test("enforces the 24-hour start-inclusive, end-exclusive window", async () => {
  const marketClosed = JSON.parse(await readFile(validFixtureFiles[3], "utf8"));
  marketClosed.window_end = "2026-08-10T08:00:00.000Z";
  marketClosed.source.provider_at = "2026-08-10T08:00:01.000Z";
  marketClosed.source.received_at = "2026-08-10T08:00:02.000Z";
  marketClosed.normalized_at = "2026-08-10T08:00:03.000Z";
  assert.equal(validateProviderBatchSemantics(marketClosed), marketClosed);

  marketClosed.window_end = "2026-08-10T08:01:00.000Z";
  assert.throws(
    () => validateProviderBatchSemantics(marketClosed),
    (error) => error instanceof ProviderBatchValidationError && error.code === "TIMESTAMP_INVALID",
  );
});

test("rejects every licensed-safe adversarial case with its stable safe code", () => {
  assert.equal(adversarialFixture.base_fixture, validFixtureFiles[0]);
  for (const definition of adversarialFixture.cases) {
    const candidate = applyCase(definition);
    assert.throws(
      () => validateProviderBatchSemantics(candidate),
      (error) =>
        error instanceof ProviderBatchValidationError &&
        error.code === definition.expected_code &&
        !error.message.includes(JSON.stringify(candidate)),
      definition.id,
    );
  }
});

test("rejects noncanonical finding order deterministically", async () => {
  const partial = JSON.parse(await readFile(validFixtureFiles[1], "utf8"));
  partial.findings.reverse();
  assert.throws(
    () => validateProviderBatchSemantics(partial),
    (error) => error instanceof ProviderBatchValidationError && error.code === "STATE_INVALID",
  );
  assert.deepEqual(
    partial.findings.toSorted(compareProviderBatchFindings).map((finding) => finding.code),
    ["BAR_GAP", "PARTIAL_BATCH"],
  );
});

test("JSON Schema rejects unknown fields, malformed scalars, ambiguous licensing, and oversize", () => {
  for (const definition of adversarialFixture.cases.filter((entry) =>
    new Set([
      "unknown-field",
      "invalid-decimal",
      "zero-decimal",
      "signed-decimal",
      "leading-zero-decimal",
      "excess-precision-decimal",
      "invalid-timestamp",
      "ambiguous-licensing",
      "oversized-series",
    ]).has(entry.id),
  )) {
    assert.equal(validateSchema(applyCase(definition)), false, definition.id);
  }
});
