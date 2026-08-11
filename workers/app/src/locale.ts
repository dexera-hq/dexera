import {
  defaultLocale,
  isLocale,
  localeCookie,
  locales,
  localizePath,
  type Locale,
} from "@dexera/web/i18n/config";

function readLocaleCookie(header: string | null): Locale | null {
  if (!header || header.length > 4096) {
    return null;
  }
  for (const part of header.split(";")) {
    const [name, ...valueParts] = part.trim().split("=");
    if (name !== localeCookie) {
      continue;
    }
    try {
      const value = decodeURIComponent(valueParts.join("="));
      return isLocale(value) ? value : null;
    } catch {
      return null;
    }
  }
  return null;
}

function matchAcceptedLocale(header: string | null): Locale | null {
  if (!header || header.length > 1024) {
    return null;
  }
  const ranges = header
    .split(",")
    .slice(0, 20)
    .map((part, index) => {
      const [rawRange, ...parameters] = part.trim().split(";");
      const range = rawRange?.trim() ?? "";
      if (!/^\*$|^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/.test(range)) {
        return null;
      }
      let quality = 1;
      for (const parameter of parameters) {
        const match = /^q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/i.exec(parameter.trim());
        if (!match?.[1]) {
          return null;
        }
        quality = Number.parseFloat(match[1]);
      }
      return { range, quality, index };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null && entry.quality > 0)
    .sort((left, right) => right.quality - left.quality || left.index - right.index);

  for (const { range } of ranges) {
    if (range === "*") {
      continue;
    }
    const exact = locales.find((locale) => locale.toLowerCase() === range.toLowerCase());
    if (exact) {
      return exact;
    }
    const language = range.split("-")[0]?.toLowerCase();
    if (!language) {
      continue;
    }
    const regional = locales.find((locale) => locale.toLowerCase().startsWith(`${language}-`));
    if (regional) {
      return regional;
    }
  }
  return null;
}

export function negotiateLocale(request: Request): Locale {
  return (
    readLocaleCookie(request.headers.get("cookie")) ??
    matchAcceptedLocale(request.headers.get("accept-language")) ??
    defaultLocale
  );
}

export function localeRedirect(request: Request): Response {
  const requestUrl = new URL(request.url);
  const location = new URL(localizePath(negotiateLocale(request), "/"), requestUrl);
  location.search = requestUrl.search;
  return new Response(null, {
    status: 307,
    headers: {
      location: location.toString(),
      "cache-control": "private, no-store",
      vary: "Cookie, Accept-Language",
      "x-content-type-options": "nosniff",
    },
  });
}
