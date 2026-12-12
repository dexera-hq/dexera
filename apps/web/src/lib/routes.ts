import type { Route } from "next";

/** Every page the application links to or redirects to, by name. */
export const ROUTES = {
  home: "/",
  login: "/login",
  signup: "/signup",
  status: "/status",
  dashboard: "/dashboard",
  terminal: "/dashboard/terminal",
  replay: "/replay",
  portfolio: "/dashboard/portfolio",
  intelligence: "/dashboard/intelligence",
  moderation: "/dashboard/moderation",
  settings: "/dashboard/settings",
} as const satisfies Record<string, Route>;

/** True for `section` itself and the pages below it. */
export function isWithin(pathname: string, section: Route): boolean {
  return pathname === section || pathname.startsWith(`${section}/`);
}
