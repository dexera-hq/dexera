import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import SwaggerParser from "@apidevtools/swagger-parser";
import {
  APPROVED_FX_SYMBOLS,
  FRESHNESS_POLICY_ID,
  validateInstrumentCatalogSemantics,
} from "./lib/instrument-catalog.mjs";
import { schemaToTypeScript } from "./lib/json-schema-to-typescript.mjs";
import {
  PROVIDER_BATCH_FINDING_CODES,
  PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT,
  PROVIDER_BATCH_MAX_INSTRUMENTS,
  validateProviderBatchSemantics,
} from "./lib/provider-batch.mjs";

const sources = [
  "contracts/openapi/v1",
  "contracts/json-schema/v1",
  "contracts/queue/v1",
  "contracts/storage/v1",
];
const sourceFiles = [];

async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await collect(file);
    } else {
      sourceFiles.push(file);
    }
  }
}

for (const source of sources) {
  await collect(source);
}
const instrumentCatalogFixtureFile = "fixtures/catalog/v1/fx-instrument-catalog.json";
const normalizedProviderBatchFixtureFile = "fixtures/provider/v1/normalized-batch-complete.json";
sourceFiles.push(instrumentCatalogFixtureFile);
sourceFiles.push(normalizedProviderBatchFixtureFile);
sourceFiles.sort();

const hash = createHash("sha256");
for (const file of sourceFiles) {
  hash
    .update(file)
    .update("\0")
    .update(await readFile(file));
}
const sourceHash = hash.digest("hex");

const marketJob = JSON.parse(await readFile("contracts/queue/v1/market-job.schema.json", "utf8"));
const instrumentCatalogSchema = JSON.parse(
  await readFile("contracts/json-schema/v1/instrument-catalog.schema.json", "utf8"),
);
const instrumentCatalog = JSON.parse(await readFile(instrumentCatalogFixtureFile, "utf8"));
validateInstrumentCatalogSemantics(instrumentCatalog, { requireInitialUnavailable: true });
const normalizedProviderBatch = JSON.parse(
  await readFile(normalizedProviderBatchFixtureFile, "utf8"),
);
validateProviderBatchSemantics(normalizedProviderBatch);
const providerSourceReferenceSchema = JSON.parse(
  await readFile("contracts/json-schema/v1/provider-source-reference.schema.json", "utf8"),
);
const licensingStateSchema = JSON.parse(
  await readFile("contracts/json-schema/v1/licensing-state.schema.json", "utf8"),
);
const normalizedOneMinuteBarSchema = JSON.parse(
  await readFile("contracts/json-schema/v1/normalized-one-minute-bar.schema.json", "utf8"),
);
const providerBatchValidationFindingSchema = JSON.parse(
  await readFile("contracts/json-schema/v1/provider-batch-validation-finding.schema.json", "utf8"),
);
const providerBatchValidationReceiptSchema = JSON.parse(
  await readFile("contracts/json-schema/v1/provider-batch-validation-receipt.schema.json", "utf8"),
);
const normalizedProviderBatchSchema = JSON.parse(
  await readFile("contracts/json-schema/v1/normalized-provider-batch.schema.json", "utf8"),
);
const ingestionStateSchema = JSON.parse(
  await readFile("contracts/json-schema/v1/ingestion-state.schema.json", "utf8"),
);
const r2ObjectReferenceSchema = JSON.parse(
  await readFile("contracts/storage/v1/r2-object-reference.schema.json", "utf8"),
);
const retentionStateSchema = JSON.parse(
  await readFile("contracts/storage/v1/retention-state.schema.json", "utf8"),
);
const sourceBatchArtifactSchema = JSON.parse(
  await readFile("contracts/storage/v1/source-batch-artifact.schema.json", "utf8"),
);
const normalizedBatchArtifactSchema = JSON.parse(
  await readFile("contracts/storage/v1/normalized-batch-artifact.schema.json", "utf8"),
);
const batchManifestSchema = JSON.parse(
  await readFile("contracts/storage/v1/batch-manifest.schema.json", "utf8"),
);
const schemaReferences = new Map(
  [
    providerSourceReferenceSchema,
    licensingStateSchema,
    normalizedOneMinuteBarSchema,
    providerBatchValidationFindingSchema,
    providerBatchValidationReceiptSchema,
    normalizedProviderBatchSchema,
    ingestionStateSchema,
    r2ObjectReferenceSchema,
    retentionStateSchema,
    sourceBatchArtifactSchema,
    normalizedBatchArtifactSchema,
    batchManifestSchema,
  ].map((schema) => [schema.$id, schema]),
);
if (
  JSON.stringify(providerBatchValidationFindingSchema.properties.code.enum) !==
  JSON.stringify(PROVIDER_BATCH_FINDING_CODES)
) {
  throw new Error("Provider batch finding-code schema and semantic priority disagree");
}
const api = await SwaggerParser.dereference("contracts/openapi/v1/openapi.yaml");
const apiError = api.components.schemas.ApiError;
const healthEnvelope = api.components.schemas.HealthEnvelope;
const marketSnapshot = api.components.schemas.MarketSnapshot;
const schemaVersionValue = marketJob.properties.schema_version.const;
const schemaVersion = JSON.stringify(schemaVersionValue);
const kinds = JSON.stringify(marketJob.properties.kind.enum);
const environments = JSON.stringify(marketJob.properties.environment.enum);

const aliases = [
  {
    propertyName: "schema_version",
    schema: marketJob.properties.schema_version,
    typeName: "SchemaVersion",
  },
  {
    propertyName: "environment",
    schema: marketJob.properties.environment,
    typeName: "Environment",
  },
  {
    propertyName: "kind",
    schema: marketJob.properties.kind,
    typeName: "MarketJobKind",
  },
  {
    propertyName: "code",
    schema: providerBatchValidationFindingSchema.properties.code,
    typeName: "ProviderBatchFindingCode",
  },
  {
    schema: providerBatchValidationFindingSchema.properties.code,
    typeName: "ProviderBatchFindingCode",
  },
  {
    ref: providerSourceReferenceSchema.$id,
    typeName: "ProviderSourceReference",
  },
  {
    ref: licensingStateSchema.$id,
    typeName: "LicensingState",
  },
  {
    ref: normalizedOneMinuteBarSchema.$id,
    typeName: "NormalizedOneMinuteBar",
  },
  {
    ref: providerBatchValidationFindingSchema.$id,
    typeName: "ProviderBatchValidationFinding",
  },
  {
    propertyName: "object_kind",
    schema: r2ObjectReferenceSchema.properties.object_kind,
    typeName: "R2ObjectKind",
  },
  {
    ref: r2ObjectReferenceSchema.$id,
    typeName: "R2ObjectReference",
  },
  {
    ref: retentionStateSchema.$id,
    typeName: "RetentionState",
  },
  {
    ref: sourceBatchArtifactSchema.$id,
    typeName: "SourceBatchArtifact",
  },
  {
    ref: normalizedBatchArtifactSchema.$id,
    typeName: "NormalizedBatchArtifact",
  },
];
const typeOptions = { aliases, references: schemaReferences };
const generatedTypes = [
  schemaToTypeScript("ApiError", apiError, typeOptions),
  schemaToTypeScript("HealthEnvelope", healthEnvelope, typeOptions),
  schemaToTypeScript("InstrumentCatalog", instrumentCatalogSchema, typeOptions),
  schemaToTypeScript("MarketJob", marketJob, typeOptions),
  schemaToTypeScript("MarketSnapshot", marketSnapshot, typeOptions),
  schemaToTypeScript("ProviderSourceReference", providerSourceReferenceSchema, typeOptions),
  schemaToTypeScript("LicensingState", licensingStateSchema, typeOptions),
  schemaToTypeScript("NormalizedOneMinuteBar", normalizedOneMinuteBarSchema, typeOptions),
  schemaToTypeScript(
    "ProviderBatchValidationFinding",
    providerBatchValidationFindingSchema,
    typeOptions,
  ),
  schemaToTypeScript(
    "ProviderBatchValidationReceipt",
    providerBatchValidationReceiptSchema,
    typeOptions,
  ),
  schemaToTypeScript("NormalizedProviderBatch", normalizedProviderBatchSchema, typeOptions),
  schemaToTypeScript("IngestionState", ingestionStateSchema, typeOptions),
  schemaToTypeScript("R2ObjectReference", r2ObjectReferenceSchema, typeOptions),
  schemaToTypeScript("RetentionState", retentionStateSchema, typeOptions),
  schemaToTypeScript("SourceBatchArtifact", sourceBatchArtifactSchema, typeOptions),
  schemaToTypeScript("NormalizedBatchArtifact", normalizedBatchArtifactSchema, typeOptions),
  schemaToTypeScript("BatchManifest", batchManifestSchema, typeOptions),
].join("\n\n");

const typescript = `// Generated by scripts/generate-contracts.mjs. Do not edit.\n// source-sha256: ${sourceHash}\n\nexport const SCHEMA_VERSION = ${schemaVersion} as const;\nexport const ENVIRONMENTS = ${environments} as const;\nexport const MARKET_JOB_KINDS = ${kinds} as const;\nexport const APPROVED_FX_SYMBOLS = ${JSON.stringify(APPROVED_FX_SYMBOLS)} as const;\nexport const FRESHNESS_POLICY_IDS = ${JSON.stringify([FRESHNESS_POLICY_ID])} as const;\nexport const INSTRUMENT_AVAILABILITY_STATES = ["enabled","unavailable","intentionally_excluded"] as const;\nexport const PROVIDER_BATCH_FINDING_CODES = ${JSON.stringify(PROVIDER_BATCH_FINDING_CODES)} as const;\nexport const PROVIDER_BATCH_MAX_INSTRUMENTS = ${PROVIDER_BATCH_MAX_INSTRUMENTS} as const;\nexport const PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT = ${PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT} as const;\nexport const R2_OBJECT_KINDS = ${JSON.stringify(r2ObjectReferenceSchema.properties.object_kind.enum)} as const;\nexport const FX_INSTRUMENT_CATALOG = ${JSON.stringify(instrumentCatalog, null, 2)} as const;\n\nexport type SchemaVersion = typeof SCHEMA_VERSION;\nexport type Environment = (typeof ENVIRONMENTS)[number];\nexport type MarketJobKind = (typeof MARKET_JOB_KINDS)[number];\nexport type ApprovedFxSymbol = (typeof APPROVED_FX_SYMBOLS)[number];\nexport type FreshnessPolicyId = (typeof FRESHNESS_POLICY_IDS)[number];\nexport type InstrumentAvailabilityState = (typeof INSTRUMENT_AVAILABILITY_STATES)[number];\nexport type ProviderBatchFindingCode = (typeof PROVIDER_BATCH_FINDING_CODES)[number];\nexport type R2ObjectKind = (typeof R2_OBJECT_KINDS)[number];\n\n${generatedTypes}\n`;

const rustFixture = `${JSON.stringify(
  {
    generated_from: "contracts/queue/v1/market-job.schema.json",
    source_sha256: sourceHash,
    schema_version: schemaVersionValue,
    kind: "ingest_universe",
    environment: "local",
  },
  null,
  2,
)}\n`;

const rustInstrumentCatalog = `${JSON.stringify(
  {
    generated_from: [
      "contracts/json-schema/v1/instrument-catalog.schema.json",
      instrumentCatalogFixtureFile,
    ],
    source_sha256: sourceHash,
    catalog: instrumentCatalog,
  },
  null,
  2,
)}\n`;

const rustNormalizedProviderBatch = `${JSON.stringify(
  {
    generated_from: [
      "contracts/json-schema/v1/normalized-provider-batch.schema.json",
      normalizedProviderBatchFixtureFile,
    ],
    source_sha256: sourceHash,
    batch: normalizedProviderBatch,
  },
  null,
  2,
)}\n`;

const outputs = new Map([
  ["contracts/generated/typescript/contracts.ts", typescript],
  ["contracts/generated/rust/market-job.json", rustFixture],
  ["contracts/generated/rust/instrument-catalog.json", rustInstrumentCatalog],
  ["contracts/generated/rust/normalized-provider-batch.json", rustNormalizedProviderBatch],
]);

let drift = false;
for (const [file, expected] of outputs) {
  if (process.argv.includes("--check")) {
    const actual = await readFile(file, "utf8").catch(() => "");
    if (actual !== expected) {
      console.error(`Generated artifact is stale: ${file}`);
      drift = true;
    }
  } else {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, expected);
    console.log(`Generated ${file}`);
  }
}

if (drift) {
  process.exitCode = 1;
}
