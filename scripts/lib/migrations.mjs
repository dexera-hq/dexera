const MIGRATION_PATTERN = /^(\d{14})_([a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/;

function assertUtcTimestamp(timestamp, filename) {
  const iso = `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}T${timestamp.slice(8, 10)}:${timestamp.slice(10, 12)}:${timestamp.slice(12, 14)}.000Z`;
  const date = new Date(iso);
  const canonical = Number.isNaN(date.valueOf())
    ? ""
    : date.toISOString().slice(0, 19).replaceAll("-", "").replaceAll(":", "").replace("T", "");
  if (canonical !== timestamp) {
    throw new Error(`${filename} does not start with a valid UTC timestamp`);
  }
}

export function orderMigrationFiles(fileNames) {
  const migrations = fileNames.filter((file) => file.endsWith(".sql"));
  if (migrations.length === 0) {
    throw new Error("No D1 migrations were found");
  }

  const timestamps = new Set();
  for (const filename of migrations) {
    const match = MIGRATION_PATTERN.exec(filename);
    if (match === null) {
      throw new Error(
        `${filename} must use the UTC timestamp format YYYYMMDDHHMMSS_description.sql`,
      );
    }
    const timestamp = match[1];
    assertUtcTimestamp(timestamp, filename);
    if (timestamps.has(timestamp)) {
      throw new Error(`D1 migration timestamp ${timestamp} is duplicated`);
    }
    timestamps.add(timestamp);
  }

  return migrations.toSorted();
}
