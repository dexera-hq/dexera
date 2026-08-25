import { normalizeLocale, type Locale } from "@dexera/localization";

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

export function intlLocale(locale: Locale = normalizeLocale(getLocale())) {
  return locale === "fr" ? "fr-FR" : "en-US";
}
