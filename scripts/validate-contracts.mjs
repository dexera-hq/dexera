import SwaggerParser from "@apidevtools/swagger-parser";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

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
for (const root of schemaRoots) {
  for (const file of (await readdir(root)).filter((name) => name.endsWith(".schema.json"))) {
    const schema = JSON.parse(await readFile(path.join(root, file), "utf8"));
    assertCanonicalTimestamps(schema, path.join(root, file));
    ajv.compile(schema);
    const schemaVersion = schema.properties?.schema_version?.const;
    if (typeof schemaVersion === "string") {
      schemaVersions.add(schemaVersion);
    }
  }
}

if (schemaVersions.size !== 1) {
  throw new Error(`Contract schema versions disagree: ${[...schemaVersions].join(", ")}`);
}

const fixtureContracts = [
  [
    "contracts/json-schema/v1/instrument-snapshot.schema.json",
    "fixtures/provider/v1/market-snapshot.json",
  ],
  [
    "contracts/json-schema/v1/explanation-state.schema.json",
    "fixtures/explanation/v1/insufficient-evidence.json",
  ],
  [
    "contracts/json-schema/v1/fixed-point-replay.schema.json",
    "fixtures/replay/fixed-point-smoke.json",
  ],
];

async function collectJsonFiles(directory) {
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

const mappedFixtures = new Set(fixtureContracts.map(([, fixtureFile]) => fixtureFile));
const repositoryFixtures = await collectJsonFiles("fixtures");
const unmappedFixtures = repositoryFixtures.filter((fixture) => !mappedFixtures.has(fixture));
if (unmappedFixtures.length > 0) {
  throw new Error(`Fixtures without contract validation: ${unmappedFixtures.join(", ")}`);
}

for (const [schemaFile, fixtureFile] of fixtureContracts) {
  const schema = JSON.parse(await readFile(schemaFile, "utf8"));
  const fixture = JSON.parse(await readFile(fixtureFile, "utf8"));
  const validate = ajv.getSchema(schema.$id);
  if (!validate) {
    throw new Error(`Validator was not registered for ${schemaFile}`);
  }
  if (!validate(fixture)) {
    throw new Error(`${fixtureFile}: ${ajv.errorsText(validate.errors)}`);
  }
}

console.log("OpenAPI, JSON Schema, queue, storage, and fixture contracts are valid.");
