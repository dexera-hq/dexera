import type { Locale } from "@dexera/localization";

import * as m from "../paraglide/messages.js";

export function localizedLandingMetadata(locale: Locale, origin: string) {
  return {
    title: `${m.meta_waitlist_title({}, { locale })} · Dexera`,
    description: m.meta_waitlist_description({}, { locale }),
    links:
      `<link rel="canonical" href="${origin}/${locale}">` +
      `<link rel="alternate" hreflang="en" href="${origin}/en">` +
      `<link rel="alternate" hreflang="fr" href="${origin}/fr">` +
      `<link rel="alternate" hreflang="x-default" href="${origin}/en">`,
  };
}

export function localizedSignInUrl(locale: Locale, requestUrl: string) {
  return new URL(`/${locale}/sign-in`, requestUrl);
}
