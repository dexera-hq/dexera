import { readdir } from "node:fs/promises";
import path from "node:path";
import { validateDashboardFixture } from "./dashboard-fixture.mjs";
import { validateFxRankingReplaySemantics } from "./fx-ranking-replay.mjs";
import { validateFxReturnsReplaySemantics } from "./fx-returns-replay.mjs";
import { validateInstrumentCatalogSemantics } from "./instrument-catalog.mjs";
import {
  validateProviderAdversarialFixture,
  validateSyntheticProviderFixture,
} from "./provider-fixtures.mjs";
import { validateProviderBatchSemantics } from "./provider-batch.mjs";
import { validateManifestSemantics } from "./storage-manifest.mjs";
import {
  validateManifestChainFixture,
  validateStorageAdversarialFixture,
} from "./storage-fixtures.mjs";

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
  ["contracts/json-schema/v1/fx-returns-replay.schema.json", "fixtures/replay/fx-returns.json"],
  ["contracts/json-schema/v1/fx-ranking-replay.schema.json", "fixtures/replay/fx-ranking.json"],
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

export const CUSTOM_FIXTURE_VALIDATORS = new Map([
  ["fixtures/ui/v1/fx-dashboard.json", validateDashboardFixture],
  ["fixtures/provider/v1/normalized-batch-adversarial.json", validateProviderAdversarialFixture],
  ["fixtures/provider/v1/synthetic-provider-batch.json", validateSyntheticProviderFixture],
  ["fixtures/storage/v1/manifest-chain.json", validateManifestChainFixture],
  ["fixtures/storage/v1/storage-adversarial.json", validateStorageAdversarialFixture],
]);

export function validateFixtureSemantics(fixtureFile, fixture) {
  if (fixtureFile === "fixtures/catalog/v1/fx-instrument-catalog.json") {
    validateInstrumentCatalogSemantics(fixture, { requireInitialUnavailable: true });
  }
  if (fixtureFile === "fixtures/replay/fx-returns.json") {
    validateFxReturnsReplaySemantics(fixture);
  }
  if (fixtureFile === "fixtures/replay/fx-ranking.json") {
    validateFxRankingReplaySemantics(fixture);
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
