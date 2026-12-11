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

function withQuery(path: Route, query: Record<string, string | null>): Route {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) search.set(key, value);
  const text = search.toString();
  return (text ? `${path}?${text}` : path) as Route;
}

/** A sign-in page (or sign up), returning to `next` afterwards when it is a safe dashboard path. */
export function loginHref(next?: unknown, { mode = "sign-in" }: { mode?: AuthMode } = {}): Route {
  return withQuery(AUTH_PAGES[mode], { next: safeNext(next) });
}

/** The web route that forgets a session cookie the API no longer accepts. */
export const EXPIRED_ROUTE = "/api/auth/expired" as Route;

/**
 * The route that forgets a session cookie the API no longer accepts, then opens sign in. Pages
 * send a request there only when it carried a token the API refused, so a stale cookie is
 * cleared once instead of sending the landing page to sign in on every visit.
 */
export function expiredHref(next?: unknown): Route {
  return withQuery(EXPIRED_ROUTE, { next: safeNext(next) });
}

/**
 * What the server knows of a request's session. `unavailable` means the API could not answer,
 * which says nothing about the session: it must not be treated as signed out. `stale` marks a
 * signed-out request whose cookie held a token the API refused (expired, revoked or signed out
 * elsewhere); a request without a cookie is signed out and not stale.
 */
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
 * refused cookie goes through `expiredHref` first, which clears it.
 */
export function signInHref(state: { stale: boolean }, next?: unknown): Route {
  return state.stale ? expiredHref(next) : loginHref(next);
}

/**
 * The sign-in and sign-up pages' redirect, or null to show the page: a valid session goes to
 * `next` or the dashboard, a refused cookie is cleared once through `expiredHref`. When the API
 * cannot answer, the page shows, so an outage never loops.
 */
export function authPageRedirect(state: SessionKind, next: unknown): Route | null {
  if (state.kind === "signed-in") return afterSignIn(next);
  if (state.kind === "signed-out" && state.stale) return expiredHref(next);
  return null;
}

/**
 * Where `expiredHref`'s route sends the browser, from its own look at the session, and whether
 * it clears the cookie: only a token the API refuses is, so a link from another site can never
 * sign anyone out. An outage opens sign in and keeps the cookie.
 */
export function expiredRedirect(state: SessionKind, next: unknown): { to: Route; clear: boolean } {
  if (state.kind === "signed-in") return { to: afterSignIn(next), clear: false };
  return { to: loginHref(next), clear: state.kind === "signed-out" && state.stale };
}

let leaving = false;

/**
 * Leaves for `href` once per page. Several requests can find the session ended at the same time,
 * and a second navigation would abort the first one midway.
 */
export function leaveOnce(href: Route) {
  if (leaving) return;
  leaving = true;
  window.location.assign(href);
}

/** Sends the browser to sign in, returning to the current dashboard page afterwards. */
export function goToLogin() {
  // The API refused the session, so its cookie goes straight through `expiredHref`, which clears
  // it and opens sign in.
  leaveOnce(expiredHref(`${window.location.pathname}${window.location.search}`));
}

/** Goes to sign in when a request failed because the session ended. True when it did. */
export function leaveIfSignedOut(error: unknown): boolean {
  if (!isSignedOut(error)) return false;
  goToLogin();
  return true;
}
