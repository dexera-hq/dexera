import type { Route } from "next";

/** Every page the application links to or redirects to, by name. */
export const ROUTES = {
  home: "/",
  login: "/login",
  status: "/status",
  dashboard: "/dashboard",
  terminal: "/dashboard/terminal",
  portfolio: "/dashboard/portfolio",
  settings: "/dashboard/settings",
} as const satisfies Record<string, Route>;

/** True for `section` itself and the pages below it. */
export function isWithin(pathname: string, section: Route): boolean {
  return pathname === section || pathname.startsWith(`${section}/`);
}

/** A minimal public profile, available only after its owner opts in. */
export function publicProfileHref(username: string): Route {
  return `/profiles/${encodeURIComponent(username)}` as Route;
}
