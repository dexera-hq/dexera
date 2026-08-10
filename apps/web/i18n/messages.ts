import type { Locale } from "@/i18n/config";
import enMessages from "@/i18n/messages/en-US.json";
import frMessages from "@/i18n/messages/fr-FR.json";

const messageCatalogs = {
  "en-US": enMessages,
  "fr-FR": frMessages,
} satisfies Record<Locale, typeof enMessages>;

export { messageCatalogs };
