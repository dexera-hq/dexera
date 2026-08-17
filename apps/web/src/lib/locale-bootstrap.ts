import type { Locale } from "@dexera/localization";

import { apiUrl } from "./api";
import { extractLocaleFromUrl, shouldRedirect } from "./i18n";

async function accountLocale(): Promise<Locale | undefined> {
  try {
    const response = await fetch(`${apiUrl}/access/me`, { credentials: "include" });
    if (!response.ok) return undefined;
    const body = (await response.json()) as {
      session: { user: { locale?: Locale } } | null;
    };
    return body.session?.user.locale;
  } catch {
    return undefined;
  }
}

export async function redirectToPreferredLocale(url = window.location.href) {
  const explicitLocale = extractLocaleFromUrl(url);
  const locale = explicitLocale ? undefined : await accountLocale();
  const decision = await shouldRedirect({ url, ...(locale ? { locale } : {}) });
  if (!decision.shouldRedirect || !decision.redirectUrl) return false;
  window.location.replace(decision.redirectUrl.href);
  return true;
}
