import {
  type ApiErrorBody,
  type EmailCodeAccepted,
  isEmailCodeAccepted,
  isErrorResponse,
  isSessionResponse,
  type SessionResponse,
} from "@dexera/api-client";

/**
 * The web application's own API routes (`app/api/**`), shared by their handlers and the
 * browser. Errors use the Rust API's `ErrorResponse` shape so one guard reads both.
 */
export const WEB_API = {
  authCode: "/api/auth/code",
  authSession: "/api/auth/session",
  health: "/api/health",
  /** GET: `InstrumentList`. */
  marketInstruments: "/api/market/instruments",
  /** GET `?instrument&interval[&limit][&before_ms]`: `CandleSeries`. */
  marketCandles: "/api/market/candles",
  /** GET `?instrument&interval`: an event stream of `MarketEvent`. */
  marketStream: "/api/market/stream",
  /** POST `AssistantRequest` with the session cookie: an event stream of `AssistantEvent`. */
  assistant: "/api/assistant",
} as const;

/** Largest `AssistantRequest` body the web route accepts, matching the Rust API's limit. */
export const ASSISTANT_BODY_BYTES = 256 * 1024;
/** History sent with each question; the API accepts at most 20 messages. */
export const ASSISTANT_HISTORY = 20;
export const ASSISTANT_MESSAGE_CHARS = 2000;

/** `POST /api/auth/code` succeeded with 202. */
export type CodeSent = EmailCodeAccepted;
export const isCodeSent = isEmailCodeAccepted;

/** `POST /api/auth/session` succeeded with 200. The token stays in the HttpOnly cookie. */
export type SignedIn = { session: SessionResponse; account_created: boolean };

export function isSignedIn(value: unknown): value is SignedIn {
  if (typeof value !== "object" || value === null) return false;
  const { session, account_created } = value as Partial<Record<keyof SignedIn, unknown>>;
  return typeof account_created === "boolean" && isSessionResponse(session);
}

/** The user-safe message of an error body, if the body is one. */
export function errorMessage(value: unknown): ApiErrorBody["message"] | undefined {
  return isErrorResponse(value) ? value.error.message : undefined;
}
