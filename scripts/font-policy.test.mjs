import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const fontsCssUrl = new URL("../apps/web/src/fonts.css", import.meta.url);

test("the web bundle declares only the approved Latin WOFF2 faces", async () => {
  const css = await readFile(fontsCssUrl, "utf8");
  const sources = [...css.matchAll(/url\("([^"]+)"\)/gu)].map((match) => match[1]);

  assert.deepEqual(sources, [
    "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
    "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
    "@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2",
    "@fontsource/barlow-condensed/files/barlow-condensed-latin-800-normal.woff2",
    "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2",
    "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-600-normal.woff2",
  ]);
  assert.equal((css.match(/@font-face/gu) ?? []).length, sources.length);
  assert.doesNotMatch(css, /latin-ext|\.woff["')]/u);
});
