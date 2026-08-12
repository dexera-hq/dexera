import { PROVIDER_BATCH_FINDING_CODES } from "./provider-batch.mjs";

export function validateProviderAdversarialFixture(fixture) {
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

export function validateSyntheticProviderFixture(fixture) {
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
