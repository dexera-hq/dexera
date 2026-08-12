import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const output = path.resolve("out");
const configuredOrigin = process.env.DEXERA_PUBLIC_ORIGIN;
assert(configuredOrigin, "DEXERA_PUBLIC_ORIGIN must be set while validating the static export");
const origin = new URL(configuredOrigin).origin;

const pages = [
  {
    locale: "en-US",
    route: "dashboard/",
    title: "Instrument availability dashboard",
    visible: "Loading instrument catalog",
    ogLocale: "en_US",
  },
  {
    locale: "fr-FR",
    route: "dashboard/",
    title: "Tableau de disponibilité des instruments",
    visible: "Chargement du catalogue d&#x27;instruments",
    ogLocale: "fr_FR",
  },
  {
    locale: "en-US",
    route: "",
    title: "Dexera",
    visible: "Dexera workspace",
    ogLocale: "en_US",
  },
  {
    locale: "fr-FR",
    route: "",
    title: "Dexera",
    visible: "Espace de travail Dexera",
    ogLocale: "fr_FR",
  },
  {
    locale: "en-US",
    route: "ui/",
    title: "Dexera UI system",
    visible: "FX market context",
    ogLocale: "en_US",
  },
  {
    locale: "fr-FR",
    route: "ui/",
    title: "Système d&#x27;interface Dexera",
    visible: "Contexte du marché FX",
    ogLocale: "fr_FR",
  },
];

for (const page of pages) {
  const pathname = `/${page.locale}/${page.route}`;
  const html = readFileSync(path.join(output, page.locale, page.route, "index.html"), "utf8");
  assert.match(html, new RegExp(`<html lang="${page.locale}"`));
  assert(html.includes(`<title>${page.title}</title>`), `missing title for ${pathname}`);
  assert(html.includes(page.visible), `missing localized content for ${pathname}`);
  assert(
    html.includes(`property="og:locale" content="${page.ogLocale}"`),
    `missing Open Graph locale for ${pathname}`,
  );
  assert(
    !/\b(?:common|dashboard|home|metadata|ui)\.[A-Za-z]/.test(html),
    `raw message key in ${pathname}`,
  );
}

assert(existsSync(path.join(output, "404.html")), "missing exported 404.html");
assert(!existsSync(path.join(output, "de-DE")), "unsupported locale was exported");

const sitemap = readFileSync(path.join(output, "sitemap.xml"), "utf8");
const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => new URL(match[1]));
assert(sitemapUrls.length > 0, "sitemap does not contain any localized pages");
const configuredLocales = [
  ...new Set(
    sitemapUrls.map((url) => {
      assert.equal(url.origin, origin, `sitemap URL uses the wrong origin: ${url.toString()}`);
      const locale = url.pathname.split("/")[1];
      assert(locale, `sitemap URL is not localized: ${url.toString()}`);
      return locale;
    }),
  ),
];

for (const url of sitemapUrls) {
  const pathname = url.pathname;
  const relativePath = pathname.replace(/^\/+|\/+$/g, "");
  const locale = relativePath.split("/")[0];
  assert(locale, `sitemap URL is not localized: ${url.toString()}`);
  const html = readFileSync(path.join(output, relativePath, "index.html"), "utf8");
  assert.match(html, new RegExp(`<html lang="${locale}"`));
  assert(
    html.includes(`rel="canonical" href="${origin}${pathname}"`),
    `missing self-canonical for ${pathname}`,
  );
  for (const alternate of [...configuredLocales, "x-default"]) {
    assert(
      html.includes(`hrefLang="${alternate}"`),
      `missing ${alternate} alternate for ${pathname}`,
    );
  }
  assert(
    !/\b(?:common|dashboard|home|metadata|ui)\.[A-Za-z]/.test(html),
    `raw message key in ${pathname}`,
  );
}
assert(sitemap.includes('hreflang="x-default"'), "missing x-default sitemap alternates");

const robots = readFileSync(path.join(output, "robots.txt"), "utf8");
assert(robots.includes(`Sitemap: ${origin}/sitemap.xml`), "robots.txt has the wrong sitemap URL");

console.log("Static localized export artifacts are complete.");
