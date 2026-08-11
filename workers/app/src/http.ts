import type { ApiError } from "../../../contracts/generated/typescript/contracts";
import { SCHEMA_VERSION } from "../../../contracts/generated/typescript/contracts";

export function jsonResponse(body: BodyInit | null | undefined, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  if (!headers.has("cache-control")) {
    headers.set("cache-control", "no-store");
  }
  headers.set("x-content-type-options", "nosniff");
  return new Response(body, { ...init, headers });
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  return jsonResponse(JSON.stringify(data), init);
}

export function apiError(
  code: string,
  message: string,
  status: number,
  requestId: string,
  headers?: HeadersInit,
): Response {
  const error: ApiError = {
    schema_version: SCHEMA_VERSION,
    code,
    message,
    request_id: requestId,
    details: {},
  };
  return json(error, { status, headers });
}
