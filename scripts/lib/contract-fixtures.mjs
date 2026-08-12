import { readdir } from "node:fs/promises";
import path from "node:path";
import { validateInstrumentCatalogSemantics } from "./instrument-catalog.mjs";
import { PROVIDER_BATCH_FINDING_CODES, validateProviderBatchSemantics } from "./provider-batch.mjs";
import { STORAGE_ERROR_CODES, validateManifestSemantics } from "./storage-manifest.mjs";

export const FIXTURE_CONTRACTS = [
  [
    "contracts/json-schema/v1/instrument-catalog.schema.json",
    "fixtures/catalog/v1/fx-instrument-catalog.json",
  ],
  [
    "contracts/json-schema/v1/instrument-snapshot.schema.json",
    "fixtures/provider/v1/market-snapshot.json",
  ],
  [
    "contracts/json-schema/v1/explanation-state.schema.json",
    "fixtures/explanation/v1/insufficient-evidence.json",
  ],
  [
    "contracts/json-schema/v1/provider-batch-validation-receipt.schema.json",
    "fixtures/provider/v1/provider-batch-validation-receipt.json",
  ],
  [
    "contracts/json-schema/v1/fixed-point-replay.schema.json",
    "fixtures/replay/fixed-point-smoke.json",
  ],
  ...["complete", "partial", "stale", "market-closed", "unavailable", "quarantined"].map(
    (state) => [
      "contracts/json-schema/v1/normalized-provider-batch.schema.json",
      `fixtures/provider/v1/normalized-batch-${state}.json`,
    ],
  ),
  ...["raw", "audit"].map((representation) => [
    "contracts/storage/v1/batch-manifest.schema.json",
    `fixtures/storage/v1/${representation}-manifest.json`,
  ]),
];

function validateDashboardFixture(fixture) {
  const allowedFreshness = new Set([
    "fresh",
    "delayed",
    "stale",
    "partial",
    "unavailable",
    "market_closed",
  ]);
  const decimalPattern = /^-?\d+\.\d+$/;
  const instrumentPattern = /^[A-Z]{3}\/[A-Z]{3}$/;
  if (
    fixture.schema_version !== "1.0.0" ||
    fixture.licensing_state !== "fixture" ||
    !fixture.fixture_id?.startsWith("licensed-safe:") ||
    !fixture.source_id?.startsWith("fixture:licensed-safe:") ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(fixture.observed_at) ||
    !Array.isArray(fixture.rows) ||
    fixture.rows.length < 12
  ) {
    return false;
  }

  const instruments = new Set();
  for (const row of fixture.rows) {
    if (
      !instrumentPattern.test(row.instrument) ||
      instruments.has(row.instrument) ||
      !decimalPattern.test(row.price) ||
      !decimalPattern.test(row.change_percent) ||
      !decimalPattern.test(row.volatility) ||
      !/^\d+$/.test(row.range_position) ||
      !allowedFreshness.has(row.freshness) ||
      !["low", "medium", "high"].includes(row.confidence) ||
      !Number.isInteger(row.evidence_count) ||
      typeof row.driver !== "string" ||
      typeof row.uncertainty !== "string"
    ) {
      return false;
    }
    instruments.add(row.instrument);
  }
  return true;
}

function validateAdversarialFixture(fixture) {
  const allowedOperations = new Set([
    "add",
    "replace",
    "remove",
    "duplicate_bar",
    "swap_bars",
    "repeat_bars",
  ]);
  const ids = new Set();
  return (
    fixture.fixture_id === "licensed-safe:normalized-fx-adversarial-v1" &&
    fixture.base_fixture === "fixtures/provider/v1/normalized-batch-complete.json" &&
    Array.isArray(fixture.cases) &&
    fixture.cases.length > 0 &&
    fixture.cases.every((entry) => {
      const valid =
        typeof entry.id === "string" &&
        !ids.has(entry.id) &&
        allowedOperations.has(entry.operation) &&
        PROVIDER_BATCH_FINDING_CODES.includes(entry.expected_code);
      ids.add(entry.id);
      return valid;
    })
  );
}

function validateSyntheticProviderFixture(fixture) {
  const allowedOperations = new Set([
    "add",
    "replace",
    "remove",
    "keep_bars",
    "duplicate_bar",
    "swap_bars",
    "repeat_bar",
  ]);
  const contexts = fixture.contexts;
  const ids = new Set();
  return (
    fixture.fixture_id === "licensed-safe:synthetic-provider-batch-v1" &&
    typeof fixture.base_input === "object" &&
    fixture.base_input !== null &&
    typeof contexts === "object" &&
    contexts !== null &&
    Array.isArray(fixture.cases) &&
    fixture.cases.length > 0 &&
    fixture.cases.every((entry) => {
      const valid =
        typeof entry.id === "string" &&
        !ids.has(entry.id) &&
        typeof entry.context === "string" &&
        Object.hasOwn(contexts, entry.context) &&
        Array.isArray(entry.operations) &&
        entry.operations.every((operation) => allowedOperations.has(operation.operation)) &&
        ((typeof entry.expected_fixture === "string" &&
          entry.expected_code === undefined &&
          entry.expected_validation === undefined) ||
          (entry.expected_fixture === undefined &&
            (entry.expected_validation === undefined ||
              entry.expected_validation === "quarantined") &&
            PROVIDER_BATCH_FINDING_CODES.includes(entry.expected_code)));
      ids.add(entry.id);
      return valid;
    })
  );
}

function validateManifestChainFixture(fixture) {
  try {
    validateManifestSemantics(fixture.correction);
    return (
      fixture.fixture_id === "licensed-safe:storage-manifest-chain-v1" &&
      fixture.base_fixture === "fixtures/storage/v1/raw-manifest.json" &&
      fixture.correction.revision === 2
    );
  } catch {
    return false;
  }
}

function validateStorageAdversarialFixture(fixture) {
  const expectedIds = [
    "malformed-hash",
    "byte-hash-mismatch",
    "unsafe-path-segment",
    "mismatched-path",
    "unknown-schema-version",
    "expired-retention",
    "raw-storage-prohibited",
    "illegal-overwrite",
    "missing-predecessor",
    "cyclic-supersession",
    "forked-supersession",
    "skipped-revision",
  ];
  return (
    fixture.fixture_id === "licensed-safe:storage-adversarial-v1" &&
    fixture.base_fixture === "fixtures/storage/v1/raw-manifest.json" &&
    JSON.stringify(fixture.cases?.map(({ id }) => id)) === JSON.stringify(expectedIds) &&
    fixture.cases.every(({ expected_code: code }) =>
      code === "SCHEMA_INVALID" ? true : STORAGE_ERROR_CODES.includes(code),
    )
  );
}

export const CUSTOM_FIXTURE_VALIDATORS = new Map([
  ["fixtures/ui/v1/fx-dashboard.json", validateDashboardFixture],
  ["fixtures/provider/v1/normalized-batch-adversarial.json", validateAdversarialFixture],
  ["fixtures/provider/v1/synthetic-provider-batch.json", validateSyntheticProviderFixture],
  ["fixtures/storage/v1/manifest-chain.json", validateManifestChainFixture],
  ["fixtures/storage/v1/storage-adversarial.json", validateStorageAdversarialFixture],
]);

export function validateFixtureSemantics(fixtureFile, fixture) {
  if (fixtureFile === "fixtures/catalog/v1/fx-instrument-catalog.json") {
    validateInstrumentCatalogSemantics(fixture, { requireInitialUnavailable: true });
  }
  if (fixtureFile.startsWith("fixtures/provider/v1/normalized-batch-")) {
    validateProviderBatchSemantics(fixture);
  }
  if (fixtureFile.startsWith("fixtures/storage/v1/") && fixtureFile.endsWith("-manifest.json")) {
    validateManifestSemantics(fixture);
  }
}

export async function collectJsonFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectJsonFiles(file)));
    } else if (entry.name.endsWith(".json")) {
      files.push(file);
    }
  }
  return files;
}
