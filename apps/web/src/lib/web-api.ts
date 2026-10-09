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
} as const;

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
