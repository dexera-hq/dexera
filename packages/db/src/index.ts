import { drizzle } from "drizzle-orm/d1";

import * as schema from "./schema";

export function createDatabase(binding: D1Database) {
  return drizzle(binding, { schema });
}

export type Database = ReturnType<typeof createDatabase>;
export { and, count, desc, eq, gt, inArray, isNull, like, lt, or } from "drizzle-orm";
export * from "./schema";
