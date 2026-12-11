import type { Route } from "next";
import { isWithin, ROUTES } from "./routes";
import { isSignedOut } from "./web-client";

const BASE = "https://dexera.invalid";

/** The two pages that sign someone in, by their mode. */
export type AuthMode = "sign-in" | "sign-up";

export const AUTH_PAGES = {
  "sign-in": ROUTES.login,
  "sign-up": ROUTES.signup,
} as const satisfies Record<AuthMode, Route>;

/**
 * Why the sign-in page was opened, when the person did not choose to: `expired` after their
 * session ended while they were using the app.
 */
export type SignInReason = "expired";

/**
 * A return path that stays on this site and inside the dashboard, or null. Anything else
 * (other origins, protocol-relative or backslash tricks, other pages) is refused, so the
 * parameter cannot become an open redirect.
 */
export function safeNext(value: unknown): Route | null {
  if (typeof value !== "string" || !value.startsWith("/") || /^\/\/|\\/.test(value)) return null;
  // Control characters (tabs, line breaks) are dropped by URL parsing and could hide a scheme.
  if (/\p{Cc}/u.test(value)) return null;
  try {
    const url = new URL(value, BASE);
    if (url.origin !== BASE || !isWithin(url.pathname, ROUTES.dashboard)) return null;
    return `${url.pathname}${url.search}` as Route;
  } catch {
    return null;
  }
}

/** Where a signed-in person goes from the sign-in pages: the safe `next`, or the dashboard. */
export function afterSignIn(next: unknown): Route {
  return safeNext(next) ?? ROUTES.dashboard;
}

/** The reason a query parameter gives, or undefined for anything else. */
export function signInReason(value: unknown): SignInReason | undefined {
  return value === "expired" ? value : undefined;
}

function withQuery(path: Route, query: Record<string, string | undefined>): Route {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) search.set(key, value);
  const text = search.toString();
  return (text ? `${path}?${text}` : path) as Route;
}

/** A sign-in page (or sign up), returning to `next` afterwards when it is a safe dashboard path. */
export function loginHref(
  next?: string,
  { mode = "sign-in", reason }: { mode?: AuthMode; reason?: SignInReason } = {},
): Route {
  return withQuery(AUTH_PAGES[mode], { next: safeNext(next) ?? undefined, reason });
}

/**
 * The route that forgets a session cookie the API no longer accepts, then opens sign in. Pages
 * send a request there only when it carried a token the API refused, so a stale cookie is
 * cleared once instead of sending the landing page to sign in on every visit.
 */
export function expiredHref(next?: string): Route {
  return withQuery("/api/auth/expired" as Route, { next: safeNext(next) ?? undefined });
}

/** What the server knows of a request's session, as the redirects below need it. */
export type SessionKind =
  | { kind: "signed-in" }
  | { kind: "signed-out"; stale: boolean }
  | { kind: "unavailable" };

/**
 * The landing page's redirect: the dashboard for a request that carries a session cookie, or null
 * to show the page. Presence only, so a public page never waits on the API. A cookie the API
 * refuses is found by the dashboard, which sends it to `expiredHref` once.
 */
export function landingRedirect(hasSessionCookie: boolean): Route | null {
  return hasSessionCookie ? ROUTES.dashboard : null;
}

/**
 * Where a signed-out request to a dashboard page goes to sign in and come back to `next`. A
 * refused cookie goes through `expiredHref` first, which clears it and says the session ended.
 */
export function signInHref(state: { stale: boolean }, next?: string): Route {
  return state.stale ? expiredHref(next) : loginHref(next);
}

/**
 * The sign-in and sign-up pages' redirect, or null to show the page: a valid session goes to
 * `next` or the dashboard, a refused cookie is cleared once through `expiredHref`. When the API
 * cannot answer, the page shows, so an outage never loops.
 */
export function authPageRedirect(state: SessionKind, next: unknown): Route | null {
  if (state.kind === "signed-in") return afterSignIn(next);
  if (state.kind === "signed-out" && state.stale) return expiredHref(safeNext(next) ?? undefined);
  return null;
}

/** What the API said of the token `expiredHref`'s route checked: none means there was no cookie. */
export type TokenCheck = "valid" | "refused" | "unknown" | "none";

/**
 * Where `expiredHref`'s route sends the browser, and whether it clears the cookie: only a token
 * the API refuses is cleared, so a link from another site can never sign anyone out.
 */
export function expiredRedirect(check: TokenCheck, next: unknown): { to: Route; clear: boolean } {
  const target = safeNext(next) ?? undefined;
  if (check === "valid") return { to: afterSignIn(target), clear: false };
  if (check === "refused") return { to: loginHref(target, { reason: "expired" }), clear: true };
  return { to: loginHref(target), clear: false };
}

/** Sends the browser to sign in, returning to the current dashboard page afterwards. */
export function goToLogin() {
  // A session that ended still has its cookie, so sign in sends it through `expiredHref`, which
  // says why. One without a cookie is simply signed out.
  window.location.assign(loginHref(`${window.location.pathname}${window.location.search}`));
}

/** Goes to sign in when a request failed because the session ended. True when it did. */
export function leaveIfSignedOut(error: unknown): boolean {
  if (!isSignedOut(error)) return false;
  goToLogin();
  return true;
}
