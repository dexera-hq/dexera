import {
  API_ERRORS,
  type ApiFailure,
  type ApiResult,
  type ErrorBody,
  type ErrorResponse,
} from "@dexera/api-client";
import { NextResponse } from "next/server";
import { logEvent } from "./log";

export const noStore = { "Cache-Control": "no-store" } as const;

export function json<T>(body: T, status = 200) {
  return NextResponse.json<T>(body, { status, headers: noStore });
}

/** An error in the API's `ErrorResponse` shape, so the browser reads one format. */
export function failureResponse({ status, error }: Pick<ApiFailure, "status" | "error">) {
  const retry = error.retry_after_seconds;
  return NextResponse.json<ErrorResponse>(
    { error },
    { status, headers: { ...noStore, ...(retry ? { "Retry-After": String(retry) } : {}) } },
  );
}

/** The API's answer passed on: its data with `status`, or its documented, user-safe error. */
export function resultResponse<T>(result: ApiResult<T>, status = 200) {
  return result.ok ? json<T>(result.data, status) : failureResponse(result);
}

/** A 204 with nothing to cache. */
export function noContent() {
  return new NextResponse(null, { status: 204, headers: noStore });
}

/** The API's answer to a change that returns nothing: 204, or its documented error. */
export function emptyResponse(result: ApiResult<undefined>) {
  return result.ok ? noContent() : failureResponse(result);
}

/** The API domain a route serves; an outage is reported in that domain's words. */
export type Domain =
  | "watchlists"
  | "waitlist"
  | "auth"
  | "account"
  | "portfolio"
  | "market"
  | "assistant"
  | "chat"
  | "alerts"
  | "notifications"
  | "wallets"
  | "pictures"
  | "news"
  | "context";

const OUTAGES = {
  watchlists: API_ERRORS.watchlists_unavailable,
  waitlist: API_ERRORS.waitlist_unavailable,
  auth: API_ERRORS.auth_unavailable,
  account: API_ERRORS.account_unavailable,
  market: API_ERRORS.market_data_unavailable,
  portfolio: API_ERRORS.portfolio_unavailable,
  assistant: API_ERRORS.assistant_unavailable,
  chat: API_ERRORS.chat_unavailable,
  alerts: API_ERRORS.alerts_unavailable,
  notifications: API_ERRORS.notifications_unavailable,
  wallets: API_ERRORS.wallets_unavailable,
  pictures: API_ERRORS.pictures_unavailable,
  news: API_ERRORS.news_unavailable,
  context: API_ERRORS.context_unavailable,
} satisfies Record<Domain, { status: number; error: ErrorBody }>;

/** The domain's outage response, logged as `event` when one is given. */
export function unavailableResponse(domain: Domain, event?: string) {
  const outage = OUTAGES[domain];
  if (event) logEvent(event, { status: outage.status });
  return failureResponse(outage);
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
export const unauthenticated = () => failureResponse(API_ERRORS.unauthenticated);

export const invalidRequest = () => failureResponse(API_ERRORS.invalid_request);

export const forbidden = () =>
  failureResponse({
    status: 403,
    error: { code: "invalid_request", message: "The request is not allowed." },
  });
