import { z } from "zod";

import { E2E_TEST_TOKEN } from "./constants";
import { apiOrigin } from "./environment";

const d1ResultSchema = z.object({
  results: z.array(z.array(z.record(z.string(), z.json()))),
  success: z.literal(true),
});

export function sql(value: string | number | null) {
  if (value === null) return "NULL";
  const stringValue = z.string().safeParse(value);
  if (!stringValue.success) return String(value);
  return `'${stringValue.data.replaceAll("'", "''")}'`;
}

export async function executeD1(command: string | string[]) {
  const response = await fetch(`${apiOrigin}/__e2e/d1`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-e2e-test-token": E2E_TEST_TOKEN,
    },
    body: JSON.stringify({ statements: Array.isArray(command) ? command : [command] }),
  });
  if (!response.ok) throw new Error(`Local D1 control request failed (${response.status})`);
  const batch = d1ResultSchema.parse(await response.json());
  return batch.results.flat();
}
