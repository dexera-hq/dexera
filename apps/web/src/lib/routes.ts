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
  settingsSecurity: "/dashboard/settings/security",
  settingsPreferences: "/dashboard/settings/preferences",
} as const satisfies Record<string, Route>;

/** True for `section` itself and the pages below it. */
export function isWithin(pathname: string, section: Route): boolean {
  return pathname === section || pathname.startsWith(`${section}/`);
}
