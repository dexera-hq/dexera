import type { ApiFailure } from "@dexera/api-client";
import { NextResponse } from "next/server";

export const noStore = { "Cache-Control": "no-store" };

type ErrorCode = ApiFailure["error"]["code"] | "forbidden";

export function errorResponse(
  status: number,
  code: ErrorCode,
  message: string,
  retryAfterSeconds?: number,
) {
  return NextResponse.json(
    {
      error: {
        code,
        message,
        ...(retryAfterSeconds ? { retry_after_seconds: retryAfterSeconds } : {}),
      },
    },
    {
      status,
      headers: {
        ...noStore,
        ...(retryAfterSeconds ? { "Retry-After": String(retryAfterSeconds) } : {}),
      },
    },
  );
}

/** Passes through the API's documented, user-safe error. */
export function failureResponse({ status, error }: ApiFailure) {
  return errorResponse(status, error.code, error.message, error.retry_after_seconds ?? undefined);
}

export function unavailableResponse(event: string) {
  // Event names only: emails, codes, tokens and upstream bodies are never logged.
  console.error(JSON.stringify({ event, status: 503 }));
  return errorResponse(503, "unavailable", "Sign in is unavailable right now. Try again later.");
}

export const invalidRequest = () =>
  errorResponse(400, "invalid_request", "The request is not valid.");

export const forbidden = () => errorResponse(403, "forbidden", "The request is not allowed.");
