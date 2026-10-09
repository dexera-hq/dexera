import type { Route } from "next";

/** The sign-in page. Dashboard pages send signed-out visitors here with a return path. */
export const LOGIN_PATH = "/login" satisfies Route;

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
    if (url.origin !== BASE) return null;
    if (url.pathname !== "/dashboard" && !url.pathname.startsWith("/dashboard/")) return null;
    return `${url.pathname}${url.search}` as Route;
  } catch {
    return null;
  }
}

export function loginHref(next?: string): Route {
  const target = safeNext(next);
  return (target ? `${LOGIN_PATH}?next=${encodeURIComponent(target)}` : LOGIN_PATH) as Route;
}

/** Sends the browser to sign in, returning to the current dashboard page afterwards. */
export function goToLogin() {
  window.location.assign(loginHref(`${window.location.pathname}${window.location.search}`));
}
