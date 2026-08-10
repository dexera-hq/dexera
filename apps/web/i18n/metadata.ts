import type { Metadata } from "next";

import {
  getLocaleEntry,
  getRouteAlternates,
  localizePath,
  type Locale,
  type PublicRouteId,
} from "@/i18n/config";
import { getPublicOrigin } from "@/i18n/origin";

interface PageMetadataInput {
  locale: Locale;
  routeId: PublicRouteId;
  title: string;
  description: string;
}

function buildPageMetadata({ locale, routeId, title, description }: PageMetadataInput): Metadata {
  const origin = getPublicOrigin();
  const routePath = getRouteAlternates(routeId)[locale];
  if (!routePath) {
    throw new RangeError(`Missing localized path for ${routeId} in ${locale}`);
  }
  const canonical = new URL(routePath, origin).toString();
  const languages = Object.fromEntries(
    Object.entries(getRouteAlternates(routeId)).map(([language, pathname]) => [
      language,
      new URL(pathname, origin).toString(),
    ]),
  );
  const alternateLocale = (["en-US", "fr-FR"] as const)
    .filter((candidate) => candidate !== locale)
    .map((candidate) => getLocaleEntry(candidate).openGraph);

  return {
    title,
    description,
    alternates: { canonical, languages },
    robots: { index: true, follow: true },
    openGraph: {
      type: "website",
      url: canonical,
      title,
      description,
      locale: getLocaleEntry(locale).openGraph,
      alternateLocale,
    },
  };
}

function absoluteLocalizedUrl(locale: Locale, pathname: string): string {
  return new URL(localizePath(locale, pathname), getPublicOrigin()).toString();
}

export { absoluteLocalizedUrl, buildPageMetadata };
