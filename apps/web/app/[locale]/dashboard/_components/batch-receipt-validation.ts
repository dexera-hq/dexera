const UTC_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function fail(message: string): never {
  throw new TypeError(`Invalid batch validation receipt: ${message}`);
}

function assertRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(`${field} must be an object`);
  }
  return value as Record<string, unknown>;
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

function assertOneOf<const T extends readonly string[]>(
  value: unknown,
  options: T,
  field: string,
): asserts value is T[number] {
  if (typeof value !== "string" || !options.some((option) => option === value)) {
    fail(`${field} is not supported`);
  }
}

function assertInteger(value: unknown, minimum: number, maximum: number, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    fail(`${field} must be an integer from ${String(minimum)} through ${String(maximum)}`);
  }
  return value as number;
}

function assertTimestamp(value: unknown, field: string): string {
  if (typeof value !== "string" || !UTC_TIMESTAMP_PATTERN.test(value)) {
    fail(`${field} must be a canonical UTC timestamp`);
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString() !== value) {
    fail(`${field} must be a valid canonical UTC timestamp`);
  }
  return value;
}

function assertUnique(values: readonly string[], field: string): void {
  if (new Set(values).size !== values.length) {
    fail(`${field} must be unique`);
  }
}

export {
  assertExactKeys,
  assertInteger,
  assertOneOf,
  assertRecord,
  assertTimestamp,
  assertUnique,
  fail,
};
