import type { Route } from "next";
import { isWithin, ROUTES } from "./routes";
import { isSignedOut } from "./web-client";

const BASE = "https://dexera.invalid";

/**
 * A return path that stays on this site and inside the dashboard, or null. Anything else
 * (other origins, protocol-relative or backslash tricks, other pages) is refused, so the
 * parameter cannot become an open redirect.
 */
export function safeNext(value: unknown): Route | null {
  if (typeof value !== "string" || !value.startsWith("/") || /^\/\/|\\/.test(value)) return null;
  try {
    const url = new URL(value, BASE);
    if (url.origin !== BASE || !isWithin(url.pathname, ROUTES.dashboard)) return null;
    return `${url.pathname}${url.search}` as Route;
  } catch {
    return null;
  }
}

/** The sign-in page, returning to `next` afterwards when it is a safe dashboard path. */
export function loginHref(next?: string): Route {
  const target = safeNext(next);
  return target ? (`${ROUTES.login}?next=${encodeURIComponent(target)}` as Route) : ROUTES.login;
}

/** Sends the browser to sign in, returning to the current dashboard page afterwards. */
export function goToLogin() {
  window.location.assign(loginHref(`${window.location.pathname}${window.location.search}`));
}

/** Goes to sign in when a request failed because the session ended. True when it did. */
export function leaveIfSignedOut(error: unknown): boolean {
  if (!isSignedOut(error)) return false;
  goToLogin();
  return true;
}
