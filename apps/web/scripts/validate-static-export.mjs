import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const output = path.resolve("out");
const origin = process.env.DEXERA_PUBLIC_ORIGIN;
assert(origin, "DEXERA_PUBLIC_ORIGIN must be set while validating the static export");

const pages = [
  {
    locale: "en-US",
    route: "",
    title: "Dexera",
    visible: "Dexera workspace",
    otherLocale: "fr-FR",
    ogLocale: "en_US",
  },
  {
    locale: "fr-FR",
    route: "",
    title: "Dexera",
    visible: "Espace de travail Dexera",
    otherLocale: "en-US",
    ogLocale: "fr_FR",
  },
  {
    locale: "en-US",
    route: "ui/",
    title: "Dexera UI system",
    visible: "FX market context",
    otherLocale: "fr-FR",
    ogLocale: "en_US",
  },
  {
    locale: "fr-FR",
    route: "ui/",
    title: "Système d&#x27;interface Dexera",
    visible: "Contexte du marché FX",
    otherLocale: "en-US",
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
    html.includes(`rel="canonical" href="${origin}${pathname}"`),
    `missing self-canonical for ${pathname}`,
  );
  for (const alternate of ["en-US", "fr-FR", "x-default"]) {
    assert(
      html.includes(`hrefLang="${alternate}"`),
      `missing ${alternate} alternate for ${pathname}`,
    );
  }
  assert(
    html.includes(`property="og:locale" content="${page.ogLocale}"`),
    `missing Open Graph locale for ${pathname}`,
  );
  assert(!/\b(?:common|home|metadata|ui)\.[A-Za-z]/.test(html), `raw message key in ${pathname}`);
}

assert(existsSync(path.join(output, "404.html")), "missing exported 404.html");
assert(!existsSync(path.join(output, "de-DE")), "unsupported locale was exported");

const sitemap = readFileSync(path.join(output, "sitemap.xml"), "utf8");
for (const pathname of ["/en-US/", "/fr-FR/", "/en-US/ui/", "/fr-FR/ui/"]) {
  assert(sitemap.includes(`<loc>${origin}${pathname}</loc>`), `missing sitemap URL ${pathname}`);
}
assert(sitemap.includes('hreflang="x-default"'), "missing x-default sitemap alternates");

const robots = readFileSync(path.join(output, "robots.txt"), "utf8");
assert(robots.includes(`Sitemap: ${origin}/sitemap.xml`), "robots.txt has the wrong sitemap URL");

console.log("Static localized export artifacts are complete.");
