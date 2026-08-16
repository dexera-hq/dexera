import type { Locale } from "@dexera/localization";

export * as m from "../paraglide/messages.js";
export {
  deLocalizeHref,
  deLocalizeUrl,
  extractLocaleFromUrl,
  getLocale,
  getLocaleForUrl,
  localizeHref,
  localizeUrl,
  shouldRedirect,
} from "../paraglide/runtime.js";

import { getLocale } from "../paraglide/runtime.js";

export function intlLocale(locale: Locale = getLocale() as Locale) {
  return locale === "fr" ? "fr-FR" : "en-US";
}
