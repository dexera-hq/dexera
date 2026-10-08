import type { ApiErrorBody, ApiFailure } from "@dexera/api-client";
import { NextResponse } from "next/server";
import { logEvent } from "./log";

export const noStore = { "Cache-Control": "no-store" } as const;

export function json<T>(body: T, status = 200) {
  return NextResponse.json<T>(body, { status, headers: noStore });
}

/** An error in the API's `ErrorResponse` shape, so the browser reads one format. */
export function errorResponse(status: number, error: ApiErrorBody) {
  const retry = error.retry_after_seconds;
  return NextResponse.json(
    { error },
    { status, headers: { ...noStore, ...(retry ? { "Retry-After": String(retry) } : {}) } },
  );
}

/** Passes through the API's documented, user-safe error. */
export function failureResponse({ status, error }: ApiFailure) {
  return errorResponse(status, error);
}

export function unavailableResponse(event: string) {
  logEvent(event, { status: 503 });
  return errorResponse(503, {
    code: "unavailable",
    message: "Sign in is unavailable right now. Try again later.",
  });
}

export const invalidRequest = () =>
  errorResponse(400, { code: "invalid_request", message: "The request is not valid." });

export const forbidden = () =>
  errorResponse(403, { code: "invalid_request", message: "The request is not allowed." });
