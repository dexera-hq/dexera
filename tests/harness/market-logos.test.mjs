import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";
import { lookup, manifest, problems, svgIn } from "../../scripts/market-logos.mjs";

const files = new URL("../../apps/web/public/assets/markets/", import.meta.url);

test("every listed logo has a file, every file is listed, and the lookup matches", () => {
  assert.deepEqual(problems(manifest()), []);
});

test("a list that could show a wrong or missing logo is refused", () => {
  const logo = (markets, rest = {}) => ({
    source: "tokens/background/BTC",
    project: "bitcoin",
    markets,
    ...rest,
  });
  const check = (logos, spotTokens = {}, present = ["btc.svg"]) => {
    const list = { logos, spotTokens };
    return problems(list, present, lookup(list));
  };
  assert.deepEqual(check({ btc: logo(["BTC-PERP"]) }), []);
  assert.match(check({ btc: logo(["BTC-PERP"]) }, {}, [])[0], /missing/);
  assert.match(check({ btc: logo(["BTC-PERP"]) }, {}, ["btc.svg", "x.svg"])[0], /not listed/);
  assert.match(check({ btc: logo(["UBTC-USDC"]) })[0], /token id/);
  assert.deepEqual(check({ btc: logo(["UBTC-USDC"]) }, { "UBTC-USDC": "0x8f" }), []);
  assert.match(check({ btc: logo(["BTC-PERP", "BTC-PERP"]) })[0], /listed by/);
  assert.match(check({ btc: logo([]) })[0], /no market/);
  assert.match(check({ btc: logo(["BTC-PERP"], { project: "" }) })[0], /project/);
  assert.match(check({ btc: logo(["BTC-PERP"], { source: "../x" }) })[0], /source/);
  assert.match(
    problems({ logos: { btc: logo(["BTC-PERP"]) }, spotTokens: {} }, ["btc.svg"], "")[0],
    /out of date/,
  );
});

test("a package module is read as one string and never run", () => {
  assert.equal(
    svgIn("var A =\n  '<svg>\\n</svg>\\n'\n\nexport { A as default }"),
    "<svg>\n</svg>\n",
  );
  assert.throws(() => svgIn("var A = steal()"));
  assert.throws(() => svgIn("export default '<svg/>'"));
});

// The API's tests rebuild every file through its SVG allowlist and expect no change
// (apps/api/src/market/logo.rs); this states the result in plain terms.
test("the carried logos hold nothing that runs or loads, and stay small", () => {
  let total = 0;
  for (const file of readdirSync(files)) {
    const svg = readFileSync(new URL(file, files), "utf8");
    assert.doesNotMatch(
      svg,
      /<(script|foreignObject|image|iframe|animate|set|a)\b|\son\w+=|javascript:|data:|@import|<!/i,
      file,
    );
    const references = svg.replace(/ xmlns(:xlink)?="http:\/\/www\.w3\.org\/[\w/]+"/g, "");
    assert.doesNotMatch(references, /https?:|url\((?!#)|href="(?!#)/, file);
    const { size } = statSync(new URL(file, files));
    assert.ok(size < 64 * 1024, `${file} is ${size} bytes`);
    total += size;
  }
  assert.ok(total < 1024 * 1024, `${total} bytes in all`);
});
