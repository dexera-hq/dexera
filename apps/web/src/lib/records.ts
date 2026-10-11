/** Whether `value` is an object whose properties can be read, as parsed JSON is checked. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The keys of a record written out as a literal, typed as its key union, in written order. */
export function keysOf<Key extends string>(record: Readonly<Record<Key, unknown>>): Key[] {
  // `Object.keys` is typed `string[]`, since objects may hold more keys than their type names.
  return Object.keys(record) as Key[];
}

/** A record with an entry for each of `keys`, made by `value` from the key and its place. */
export function recordOf<Key extends string, Value>(
  keys: readonly Key[],
  value: (key: Key, index: number) => Value,
): Record<Key, Value> {
  // `Object.fromEntries` cannot know that every key was given a value.
  return Object.fromEntries(keys.map((key, index) => [key, value(key, index)])) as Record<
    Key,
    Value
  >;
}
