import type { MetadataRoute } from "next";

import { getRouteAlternates, locales, publicRoutes } from "@/i18n/config";
import { getPublicOrigin } from "@/i18n/origin";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = getPublicOrigin();
  return publicRoutes.flatMap((route) =>
    locales.map((locale) => {
      const alternates = getRouteAlternates(route.id);
      return {
        url: new URL(alternates[locale] ?? `/${locale}${route.pathname}`, origin).toString(),
        alternates: {
          languages: Object.fromEntries(
            Object.entries(alternates).map(([language, pathname]) => [
              language,
              new URL(pathname, origin).toString(),
            ]),
          ),
        },
      };
    }),
  );
}
