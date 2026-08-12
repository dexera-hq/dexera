import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { registerContractSchemas } from "./lib/contract-schemas.mjs";
import {
  StorageContractError,
  contentHash,
  deriveManifestId,
  validateImmutableWrites,
  validateManifestChain,
  validateManifestSemantics,
  validateObjectReference,
} from "./lib/storage-manifest.mjs";
import { validateStorageAdversarialFixture } from "./lib/storage-fixtures.mjs";

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
addFormats(ajv);
const schemaFiles = [
  "contracts/json-schema/v1/licensing-state.schema.json",
  ...(await readdir("contracts/storage/v1"))
    .filter((file) => file.endsWith(".schema.json"))
    .map((file) => path.join("contracts/storage/v1", file)),
];
registerContractSchemas(
  ajv,
  await Promise.all(schemaFiles.map(async (file) => JSON.parse(await readFile(file, "utf8")))),
);
const validateManifest = ajv.getSchema(
  "https://dexera.internal/contracts/storage/v1/batch-manifest.schema.json",
);
const rawManifest = JSON.parse(await readFile("fixtures/storage/v1/raw-manifest.json", "utf8"));
const auditManifest = JSON.parse(await readFile("fixtures/storage/v1/audit-manifest.json", "utf8"));
const chainFixture = JSON.parse(await readFile("fixtures/storage/v1/manifest-chain.json", "utf8"));
const adversarialFixture = JSON.parse(
  await readFile("fixtures/storage/v1/storage-adversarial.json", "utf8"),
);

function clone(value = rawManifest) {
  return structuredClone(value);
}

function identify(manifest) {
  manifest.id = deriveManifestId(manifest);
  return manifest;
}

function assertStorageError(action, code) {
  assert.throws(
    action,
    (error) => error instanceof StorageContractError && error.code === code,
    code,
  );
}

test("validates raw-permitted and licensed-safe audit manifests", () => {
  assert.ok(validateManifest);
  for (const manifest of [rawManifest, auditManifest, chainFixture.correction]) {
    assert.equal(validateManifest(manifest), true, JSON.stringify(validateManifest.errors));
    assert.equal(validateManifestSemantics(manifest), manifest);
  }
  assert.equal(rawManifest.source.representation, "raw_payload");
  assert.equal(auditManifest.source.representation, "audit_record");
  assert.ok(auditManifest.source.licensing.restrictions.includes("storage_not_permitted"));
});

test("derives stable manifest identity and immutable correction lineage", () => {
  const reordered = Object.fromEntries(Object.entries(rawManifest).reverse());
  assert.equal(deriveManifestId(rawManifest), rawManifest.id);
  assert.equal(deriveManifestId(reordered), rawManifest.id);
  assert.notEqual(chainFixture.correction.id, rawManifest.id);
  assert.equal(chainFixture.correction.supersedes, rawManifest.id);
  assert.equal(chainFixture.correction.source.object.supersedes, rawManifest.source.object.id);
  assert.equal(
    chainFixture.correction.normalized.object.supersedes,
    rawManifest.normalized.object.id,
  );
  assert.equal(validateManifestChain([rawManifest, chainFixture.correction]).length, 2);

  const reusedSource = clone(chainFixture.correction);
  reusedSource.source.object = clone(rawManifest.source.object);
  identify(reusedSource);
  assert.equal(validateManifestChain([rawManifest, reusedSource]).length, 2);

  reusedSource.source.object.content_type = "text/plain";
  identify(reusedSource);
  assertStorageError(
    () => validateManifestChain([rawManifest, reusedSource]),
    "SUPERSESSION_INVALID",
  );
});

test("validates hashes and permits only byte-identical idempotent writes", () => {
  const bytes = Buffer.from("licensed-safe-storage-fixture");
  const hash = contentHash(bytes);
  const reference = clone().source.object;
  reference.content_hash = hash;
  reference.id = `object:${hash}`;
  reference.key = `v1/source/raw/2026/08/12/${hash.slice("sha256:".length)}`;
  reference.byte_length = bytes.byteLength;

  assert.equal(validateObjectReference(reference, bytes), reference);
  assert.equal(
    validateImmutableWrites([
      { reference, bytes },
      { reference: clone(reference), bytes: Buffer.from(bytes) },
    ]).length,
    2,
  );
  assertStorageError(
    () => validateObjectReference(reference, Buffer.from("changed")),
    "HASH_MISMATCH",
  );
  assertStorageError(
    () =>
      validateImmutableWrites([
        { reference, bytes },
        { reference: clone(reference), bytes: Buffer.from("changed") },
      ]),
    "IMMUTABLE_OVERWRITE",
  );

  const manifestBytes = Buffer.from(JSON.stringify(rawManifest));
  const manifestHash = contentHash(manifestBytes);
  const manifestReference = {
    ...clone(reference),
    id: `object:${manifestHash}`,
    object_kind: "batch_manifest",
    key: `v1/manifests/2026/08/12/${manifestHash.slice("sha256:".length)}`,
    byte_length: manifestBytes.byteLength,
    content_hash: manifestHash,
  };
  assert.equal(validateObjectReference(manifestReference, manifestBytes), manifestReference);
});

test("rejects malformed hashes, unsafe paths, and unknown versions at the schema boundary", () => {
  const malformedHash = clone();
  malformedHash.source.object.content_hash = "sha256:not-a-digest";
  assert.equal(validateManifest(malformedHash), false);

  const unsafePath = clone();
  unsafePath.source.object.key =
    "v1/source/raw/2026/08/12/../aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  assert.equal(validateManifest(unsafePath), false);

  for (const [field, value] of [
    ["schema_version", "2.0.0"],
    ["layout_version", "v2"],
  ]) {
    const unknownVersion = clone();
    unknownVersion[field] = value;
    assert.equal(validateManifest(unknownVersion), false, field);
  }
});

test("rejects path, retention, licensing, and lineage semantic violations", () => {
  const mismatchedPath = clone();
  mismatchedPath.source.object.key =
    "v1/source/raw/2026/08/11/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  identify(mismatchedPath);
  assertStorageError(() => validateManifestSemantics(mismatchedPath), "INVALID_PATH");

  const expired = clone();
  expired.source.retention = {
    schema_version: "1.0.0",
    state: "expires_at",
    expires_at: expired.created_at,
  };
  identify(expired);
  assertStorageError(() => validateManifestSemantics(expired), "RETENTION_EXPIRED");

  const prohibited = clone();
  prohibited.source.licensing = {
    schema_version: "1.0.0",
    state: "restricted",
    rights_reference_id: "rights:fixture:licensed-safe-storage-v1",
    restrictions: ["storage_not_permitted"],
  };
  prohibited.source.object.licensing_state = "restricted";
  prohibited.normalized.object.licensing_state = "restricted";
  identify(prohibited);
  assertStorageError(() => validateManifestSemantics(prohibited), "RAW_STORAGE_PROHIBITED");

  const mismatchedSource = clone();
  mismatchedSource.normalized.source_batch_id =
    "source-batch:licensed-safe:different:20260812t0803z";
  identify(mismatchedSource);
  assertStorageError(() => validateManifestSemantics(mismatchedSource), "LINEAGE_INVALID");
});

test("rejects missing, cyclic, forked, and skipped supersession chains", () => {
  assertStorageError(
    () => validateManifestChain([chainFixture.correction]),
    "SUPERSESSION_INVALID",
  );

  const cyclic = clone(chainFixture.correction);
  cyclic.supersedes = cyclic.id;
  assertStorageError(() => validateManifestChain([rawManifest, cyclic]), "SUPERSESSION_INVALID");

  const fork = clone(chainFixture.correction);
  fork.normalized.batch_id = "batch:licensed-safe:storage-fork:20260812t0804z";
  identify(fork);
  assertStorageError(
    () => validateManifestChain([rawManifest, chainFixture.correction, fork]),
    "SUPERSESSION_INVALID",
  );

  const skipped = clone(chainFixture.correction);
  skipped.revision = 3;
  identify(skipped);
  assertStorageError(() => validateManifestChain([rawManifest, skipped]), "SUPERSESSION_INVALID");

  const disconnectedRoot = clone(rawManifest);
  disconnectedRoot.normalized.batch_id = "batch:licensed-safe:storage-root-two:20260812t0803z";
  identify(disconnectedRoot);
  assertStorageError(
    () => validateManifestChain([rawManifest, disconnectedRoot]),
    "SUPERSESSION_INVALID",
  );
});

test("keeps every licensed-safe adversarial scenario bound to its stable safe code", () => {
  assert.deepEqual(adversarialFixture.cases, [
    { id: "malformed-hash", expected_code: "SCHEMA_INVALID" },
    { id: "byte-hash-mismatch", expected_code: "HASH_MISMATCH" },
    { id: "unsafe-path-segment", expected_code: "SCHEMA_INVALID" },
    { id: "mismatched-path", expected_code: "INVALID_PATH" },
    { id: "unknown-schema-version", expected_code: "SCHEMA_INVALID" },
    { id: "expired-retention", expected_code: "RETENTION_EXPIRED" },
    { id: "raw-storage-prohibited", expected_code: "RAW_STORAGE_PROHIBITED" },
    { id: "illegal-overwrite", expected_code: "IMMUTABLE_OVERWRITE" },
    { id: "missing-predecessor", expected_code: "SUPERSESSION_INVALID" },
    { id: "cyclic-supersession", expected_code: "SUPERSESSION_INVALID" },
    { id: "forked-supersession", expected_code: "SUPERSESSION_INVALID" },
    { id: "skipped-revision", expected_code: "SUPERSESSION_INVALID" },
  ]);
  assert.equal(validateStorageAdversarialFixture(adversarialFixture), true);

  const incorrectCode = clone(adversarialFixture);
  incorrectCode.cases[1].expected_code = "RAW_STORAGE_PROHIBITED";
  assert.equal(validateStorageAdversarialFixture(incorrectCode), false);
});
