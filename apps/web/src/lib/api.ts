import type { AppType } from "@dexera/api";
import { hc } from "hono/client";

export const apiUrl = import.meta.env?.VITE_API_URL ?? "http://localhost:8787";

export const api = hc<AppType>(apiUrl, { init: { credentials: "include" } });

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
    this.name = "ApiError";
  }
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "content-type": "application/json",
      ...init?.headers,
    },
  });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new ApiError(payload.error ?? "request_failed", response.status);
  return payload;
}
