import { STORAGE_ERROR_CODES, validateManifestSemantics } from "./storage-manifest.mjs";

const STORAGE_ADVERSARIAL_CASES = [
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
];

function matchesStorageAdversarialCases(cases) {
  return (
    Array.isArray(cases) &&
    cases.length === STORAGE_ADVERSARIAL_CASES.length &&
    cases.every((entry, index) => {
      const expected = STORAGE_ADVERSARIAL_CASES[index];
      return (
        typeof entry === "object" &&
        entry !== null &&
        !Array.isArray(entry) &&
        Object.keys(entry).length === 2 &&
        entry.id === expected.id &&
        entry.expected_code === expected.expected_code &&
        (entry.expected_code === "SCHEMA_INVALID" ||
          STORAGE_ERROR_CODES.includes(entry.expected_code))
      );
    })
  );
}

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
  return (
    fixture.fixture_id === "licensed-safe:storage-adversarial-v1" &&
    fixture.base_fixture === "fixtures/storage/v1/raw-manifest.json" &&
    matchesStorageAdversarialCases(fixture.cases)
  );
}
