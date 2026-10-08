/**
 * The session token lives only in this HttpOnly cookie. The `__Host-` prefix requires
 * Secure, Path=/ and no Domain; browsers treat localhost and 127.0.0.1 as secure.
 */
export const SESSION_COOKIE = "__Host-dexera_session";

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function sessionToken(value: string | undefined): string | undefined {
  return value && TOKEN_PATTERN.test(value) ? value : undefined;
}

export function sessionCookie(token: string, expiresAtMs: number) {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    secure: true,
    sameSite: "lax" as const,
    path: "/",
    expires: new Date(expiresAtMs),
  };
}

export const expiredSessionCookie = {
  name: SESSION_COOKIE,
  value: "",
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: 0,
};
