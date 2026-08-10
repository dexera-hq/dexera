import { defineRouting } from "next-intl/routing";

import { defaultLocale, locales } from "@/i18n/config";

const routing = defineRouting({
  locales,
  defaultLocale,
  localePrefix: "always",
  localeDetection: false,
});

export { routing };
