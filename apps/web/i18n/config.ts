const localeRegistry = [
  { id: "en-US", label: "English (United States)", openGraph: "en_US" },
  { id: "fr-FR", label: "Français (France)", openGraph: "fr_FR" },
] as const;

const publicRoutes = [
  { id: "home", pathname: "/" },
  { id: "dashboard", pathname: "/dashboard/" },
  { id: "ui", pathname: "/ui/" },
] as const;

const locales = localeRegistry.map((entry) => entry.id);
const defaultLocale = "en-US" as const;
const localeCookie = "dexera_locale" as const;
const localeCookieMaxAge = 31_536_000;

type Locale = (typeof localeRegistry)[number]["id"];
type PublicRouteId = (typeof publicRoutes)[number]["id"];
type PublicRoutePath = (typeof publicRoutes)[number]["pathname"];

function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && locales.some((locale) => locale === value);
}

function getLocaleEntry(locale: Locale) {
  const entry = localeRegistry.find((candidate) => candidate.id === locale);
  if (!entry) {
    throw new RangeError(`Unsupported locale: ${locale}`);
  }
  return entry;
}

function getPublicRoute(id: PublicRouteId) {
  const route = publicRoutes.find((candidate) => candidate.id === id);
  if (!route) {
    throw new RangeError(`Unsupported public route: ${id}`);
  }
  return route;
}

function localizePath(locale: Locale, pathname: string): string {
  const normalized = pathname === "/" ? "/" : `/${pathname.replace(/^\/+|\/+$/g, "")}/`;
  return `/${locale}${normalized}`;
}

function replacePathLocale(pathname: string, locale: Locale): string {
  const segments = pathname.split("/");
  if (segments.length < 2 || !isLocale(segments[1])) {
    throw new RangeError(`Pathname is not localized: ${pathname}`);
  }
  segments[1] = locale;
  return segments.join("/") || localizePath(locale, "/");
}

function getRouteAlternates(
  routeId: PublicRouteId,
  supportedLocales: readonly string[] = locales,
): Record<string, string> {
  const route = getPublicRoute(routeId);
  const entries = supportedLocales.map((locale) => [locale, `/${locale}${route.pathname}`]);
  return Object.fromEntries([
    ...entries,
    ["x-default", `/${defaultLocale}${route.pathname}`],
  ]) as Record<string, string>;
}

export {
  defaultLocale,
  getLocaleEntry,
  getPublicRoute,
  getRouteAlternates,
  isLocale,
  localeCookie,
  localeCookieMaxAge,
  localeRegistry,
  locales,
  localizePath,
  publicRoutes,
  replacePathLocale,
};
export type { Locale, PublicRouteId, PublicRoutePath };
