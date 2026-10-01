import Ajv from "ajv";
import healthSchema from "./generated/health.schema.json";
import type { components } from "./generated/openapi";

export type HealthResponse = components["schemas"]["HealthResponse"];

const validateHealth = new Ajv({ strict: true }).compile<HealthResponse>(healthSchema);

export function parseHealthResponse(value: unknown): HealthResponse {
  if (!validateHealth(value)) {
    throw new Error("The API returned an invalid health response.");
  }
  return value;
}

export async function getHealth({
  baseUrl,
  signal,
}: {
  baseUrl: string;
  signal?: AbortSignal;
}): Promise<HealthResponse> {
  const response = await fetch(new URL("/healthz", baseUrl), {
    cache: "no-store",
    signal: signal ?? AbortSignal.timeout(3_000),
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`API health request failed (${response.status}).`);
  return parseHealthResponse(await response.json());
}
