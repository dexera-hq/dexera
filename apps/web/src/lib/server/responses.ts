import type { ApiErrorBody, ApiFailure } from "@dexera/api-client";
import { NextResponse } from "next/server";
import { SITE } from "@/lib/site";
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

/** User-safe outage messages, matching the Rust API's wording for each domain. */
export const UNAVAILABLE = {
  auth: "Sign in is unavailable right now. Try again later.",
  market: "Market data is unavailable right now. Try again later.",
  assistant: `${SITE.assistant} is unavailable right now. Try again later.`,
} as const;

export function unavailableResponse(event: string, message: string = UNAVAILABLE.auth) {
  logEvent(event, { status: 503 });
  return errorResponse(503, { code: "unavailable", message });
}

/**
 * Passes an API event stream through unchanged; the browser validates every event against
 * the contract. no-transform stops compression from buffering it, and cancelling the
 * response (the visitor left) cancels the upstream request.
 */
export function eventStream(body: ReadableStream<Uint8Array>) {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

/** The request has no session cookie; the browser should send the person to sign in. */
export const unauthenticated = () =>
  errorResponse(401, { code: "unauthenticated", message: "Sign in to continue." });

export const invalidRequest = () =>
  errorResponse(400, { code: "invalid_request", message: "The request is not valid." });

export const forbidden = () =>
  errorResponse(403, { code: "invalid_request", message: "The request is not allowed." });
