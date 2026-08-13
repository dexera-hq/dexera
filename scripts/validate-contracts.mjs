import SwaggerParser from "@apidevtools/swagger-parser";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import {
  CUSTOM_FIXTURE_VALIDATORS,
  FIXTURE_CONTRACTS,
  collectJsonFiles,
  validateFixtureSemantics,
} from "./lib/contract-fixtures.mjs";
import { registerContractSchemas } from "./lib/contract-schemas.mjs";
import { assertIngestionStateContract } from "./lib/ingestion-state-contract.mjs";
import { PROVIDER_BATCH_FINDING_CODES } from "./lib/provider-batch.mjs";

const api = await SwaggerParser.validate("contracts/openapi/v1/openapi.yaml");

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
addFormats(ajv);

const canonicalUtcPattern = String.raw`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$`;

function assertCanonicalTimestamps(value, location) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertCanonicalTimestamps(entry, `${location}[${index}]`));
    return;
  }
  if (typeof value !== "object" || value === null) {
    return;
  }
  if (value.format === "date-time" && value.pattern !== canonicalUtcPattern) {
    throw new Error(`${location} must require canonical millisecond UTC timestamps`);
  }
  for (const [key, entry] of Object.entries(value)) {
    assertCanonicalTimestamps(entry, `${location}.${key}`);
  }
}

assertCanonicalTimestamps(api, "contracts/openapi/v1/openapi.yaml");

const schemaRoots = ["contracts/json-schema/v1", "contracts/queue/v1", "contracts/storage/v1"];
const schemaVersions = new Set([api.info.version]);
const schemas = [];
for (const root of schemaRoots) {
  for (const file of (await readdir(root)).filter((name) => name.endsWith(".schema.json"))) {
    const schema = JSON.parse(await readFile(path.join(root, file), "utf8"));
    assertCanonicalTimestamps(schema, path.join(root, file));
    schemas.push(schema);
    const schemaVersion = schema.properties?.schema_version?.const;
    if (typeof schemaVersion === "string") {
      schemaVersions.add(schemaVersion);
    }
  }
}
registerContractSchemas(ajv, schemas);
const providerBatchFindingSchema = schemas.find(
  (schema) =>
    schema.$id ===
    "https://dexera.internal/contracts/v1/provider-batch-validation-finding.schema.json",
);
const providerBatchValidationReceiptSchema = schemas.find(
  (schema) =>
    schema.$id ===
    "https://dexera.internal/contracts/v1/provider-batch-validation-receipt.schema.json",
);
if (
  JSON.stringify(providerBatchFindingSchema?.properties.code.enum) !==
  JSON.stringify(PROVIDER_BATCH_FINDING_CODES)
) {
  throw new Error("Provider batch finding-code schema and semantic priority disagree");
}
if (
  JSON.stringify(providerBatchValidationReceiptSchema?.properties.finding_codes.items.enum) !==
  JSON.stringify(PROVIDER_BATCH_FINDING_CODES)
) {
  throw new Error("Provider batch receipt finding codes and semantic priority disagree");
}

if (schemaVersions.size !== 1) {
  throw new Error(`Contract schema versions disagree: ${[...schemaVersions].join(", ")}`);
}

const mappedFixtures = new Set([
  ...FIXTURE_CONTRACTS.map(([, fixtureFile]) => fixtureFile),
  ...CUSTOM_FIXTURE_VALIDATORS.keys(),
]);
const repositoryFixtures = await collectJsonFiles("fixtures");
const unmappedFixtures = repositoryFixtures.filter((fixture) => !mappedFixtures.has(fixture));
if (unmappedFixtures.length > 0) {
  throw new Error(`Fixtures without contract validation: ${unmappedFixtures.join(", ")}`);
}

for (const [schemaFile, fixtureFile] of FIXTURE_CONTRACTS) {
  const schema = JSON.parse(await readFile(schemaFile, "utf8"));
  const fixture = JSON.parse(await readFile(fixtureFile, "utf8"));
  const validate = ajv.getSchema(schema.$id);
  if (!validate) {
    throw new Error(`Validator was not registered for ${schemaFile}`);
  }
  if (!validate(fixture)) {
    throw new Error(`${fixtureFile}: ${ajv.errorsText(validate.errors)}`);
  }
  validateFixtureSemantics(fixtureFile, fixture);
}

for (const [fixtureFile, validate] of CUSTOM_FIXTURE_VALIDATORS) {
  const fixture = JSON.parse(await readFile(fixtureFile, "utf8"));
  if (!validate(fixture)) {
    throw new Error(`${fixtureFile}: invalid licensed-safe custom fixture`);
  }
}

assertIngestionStateContract(
  ajv,
  "https://dexera.internal/contracts/v1/ingestion-state.schema.json",
);

console.log("OpenAPI, JSON Schema, queue, storage, and versioned fixtures are valid.");
