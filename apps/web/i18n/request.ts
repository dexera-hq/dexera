import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import * as rootParams from "next/root-params";

import { messageCatalogs } from "@/i18n/messages";
import { routing } from "@/i18n/routing";

export default getRequestConfig(async ({ locale }) => {
  let resolvedLocale = locale;
  if (!resolvedLocale) {
    const paramLocale = await rootParams.locale();
    if (!hasLocale(routing.locales, paramLocale)) {
      throw new RangeError(`Unsupported locale: ${String(paramLocale)}`);
    }
    resolvedLocale = paramLocale;
  }

  return {
    locale: resolvedLocale,
    messages: messageCatalogs[resolvedLocale],
    timeZone: "UTC",
    onError(error) {
      throw error;
    },
    getMessageFallback({ namespace, key }) {
      throw new Error(`Missing localized message: ${[namespace, key].filter(Boolean).join(".")}`);
    },
  };
});
