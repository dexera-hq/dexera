import type { Locale } from "@dexera/localization";
import type { QueryClient } from "@tanstack/react-query";

import { accessSessionQueryOptions } from "./access-queries";
import { extractLocaleFromUrl, shouldRedirect } from "./i18n";

async function accountLocale(queryClient: QueryClient): Promise<Locale | undefined> {
  try {
    const access = await queryClient.fetchQuery(accessSessionQueryOptions());
    return access.session?.user.locale;
  } catch {
    return undefined;
  }
}

export async function redirectToPreferredLocale(
  queryClient: QueryClient,
  url = window.location.href,
) {
  const explicitLocale = extractLocaleFromUrl(url);
  const locale: Locale | undefined = explicitLocale ? undefined : await accountLocale(queryClient);
  const decision = await shouldRedirect({ url, ...(locale ? { locale } : {}) });
  if (!decision.shouldRedirect || !decision.redirectUrl) return false;
  window.location.replace(decision.redirectUrl.href);
  return true;
}
