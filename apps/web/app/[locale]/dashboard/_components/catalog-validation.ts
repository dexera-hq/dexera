function fail(message: string): never {
  throw new TypeError(`Invalid instrument catalog: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertRecord(value: unknown, field: string): Record<string, unknown> {
  if (!isRecord(value)) {
    fail(`${field} must be an object`);
  }
  return value;
}

function assertExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
  field: string,
): void {
  const actual = Object.keys(value).sort();
  const required = [...expected].sort();
  if (actual.length !== required.length || actual.some((key, index) => key !== required[index])) {
    fail(`${field} has unexpected or missing fields`);
  }
}

function assertArray(value: unknown, length: number, field: string): unknown[] {
  if (!Array.isArray(value) || value.length !== length) {
    fail(`${field} must contain exactly ${String(length)} entries`);
  }
  return value;
}

function assertNonEmptyString(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    fail(`${field} must be a non-empty string`);
  }
}

function assertOneOf<const T extends readonly string[]>(
  value: unknown,
  options: T,
  field: string,
): asserts value is T[number] {
  if (typeof value !== "string" || !options.some((option) => option === value)) {
    fail(`${field} is not supported`);
  }
}

function assertUnique(values: readonly string[], field: string): void {
  if (new Set(values).size !== values.length) {
    fail(`${field} must be unique`);
  }
}

export {
  assertArray,
  assertExactKeys,
  assertNonEmptyString,
  assertOneOf,
  assertRecord,
  assertUnique,
  fail,
};
