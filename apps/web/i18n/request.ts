import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import * as rootParams from "next/root-params";

import type { Locale } from "@/i18n/config";
import enMessages from "@/i18n/messages/en-US.json";
import frMessages from "@/i18n/messages/fr-FR.json";
import { routing } from "@/i18n/routing";

const messageCatalogs: Record<Locale, typeof enMessages> = {
  "en-US": enMessages,
  "fr-FR": frMessages,
};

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
