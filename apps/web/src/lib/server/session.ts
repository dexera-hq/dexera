import { isSessionToken, type SessionToken } from "@dexera/api-client";
import { cookies } from "next/headers";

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

export function sessionCookie(token: SessionToken, expiresAtMs: number) {
  return { ...attributes, value: token, expires: new Date(expiresAtMs) };
}

export const expiredSessionCookie = { ...attributes, value: "", maxAge: 0 };
