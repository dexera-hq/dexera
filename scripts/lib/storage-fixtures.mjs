import { STORAGE_ERROR_CODES, validateManifestSemantics } from "./storage-manifest.mjs";

export function validateManifestChainFixture(fixture) {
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

export function validateStorageAdversarialFixture(fixture) {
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
