import {
  type ApiResult,
  isSessionToken,
  type SessionCreated,
  type SessionToken,
} from "@dexera/api-client";
import { cookies } from "next/headers";
import type { SignedIn } from "@/lib/web-api";
import { failureResponse, json, unauthenticated } from "./responses";

/**
 * The session token lives only in this HttpOnly cookie. The `__Host-` prefix requires
 * Secure, Path=/ and no Domain; browsers treat localhost and 127.0.0.1 as secure.
 */
export const SESSION_COOKIE = "__Host-dexera_session";

const attributes = {
  name: SESSION_COOKIE,
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  path: "/",
} as const;

/** The request's session token, if its cookie holds a well-formed one. */
export async function sessionToken(): Promise<SessionToken | undefined> {
  const value = (await cookies()).get(SESSION_COOKIE)?.value;
  return isSessionToken(value) ? value : undefined;
}

/** Runs `handler` with the request's session token, or answers 401 when there is none. */
export async function withSession(
  handler: (token: SessionToken) => Promise<Response>,
): Promise<Response> {
  const token = await sessionToken();
  return token ? handler(token) : unauthenticated();
}

export function sessionCookie(token: SessionToken, expiresAtMs: number) {
  return { ...attributes, value: token, expires: new Date(expiresAtMs) };
}

export const expiredSessionCookie = { ...attributes, value: "", maxAge: 0 };

/**
 * The answer to a sign up or sign in: the account for the browser, and the token only in the
 * HttpOnly cookie. A refusal passes on the API's error.
 */
export function signedInResponse(result: ApiResult<SessionCreated>) {
  if (!result.ok) return failureResponse(result);
  const { token, account, expires_at_ms, account_created } = result.data;
  const response = json<SignedIn>({ session: { account, expires_at_ms }, account_created });
  response.cookies.set(sessionCookie(token, expires_at_ms));
  return response;
}
