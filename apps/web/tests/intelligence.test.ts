import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_INTELLIGENCE_VIEW,
  type IntelligenceView,
  parseIntelligenceView,
  serializeIntelligenceView,
} from "../src/lib/intelligence-view";
import { newsQuery, overviewQuery } from "../src/lib/server/intelligence";

test("the Intelligence view's cookie keeps the tab, filters and rows", () => {
  const view: IntelligenceView = {
    tab: "markets",
    categories: ["central_banks", "macro"],
    markets: ["PAXG-PERP", "BTC-PERP"],
    rows: "scan",
    cards: ["SOL-PERP"],
    hideQuiet: true,
  };
  assert.deepEqual(parseIntelligenceView(serializeIntelligenceView(view)), view);
  assert.deepEqual(
    parseIntelligenceView(serializeIntelligenceView(DEFAULT_INTELLIGENCE_VIEW)),
    DEFAULT_INTELLIGENCE_VIEW,
  );
});

test("a malformed Intelligence cookie falls back field by field", () => {
  // An older version starts over.
  for (const value of [undefined, "", "3~feed~macro~BTC-PERP~read", "garbage"])
    assert.deepEqual(parseIntelligenceView(value), DEFAULT_INTELLIGENCE_VIEW);
  assert.deepEqual(
    parseIntelligenceView("4~sources~gossip~DOGE~tiny~_~show"),
    DEFAULT_INTELLIGENCE_VIEW,
  );
  // Markets the API does not read news for, and repeats, are dropped one by one.
  assert.deepEqual(
    parseIntelligenceView("4~feed~macro,gossip,macro~PURR/USDC,ETH-PERP~scan~_~show").markets,
    ["ETH-PERP"],
  );
  assert.deepEqual(parseIntelligenceView("4~feed~macro,gossip,macro~_~scan~_~show").categories, [
    "macro",
  ]);
});

test("news queries are checked for shape before they reach the API", () => {
  const url = (query: string) => new URL(`http://dexera.test/api/intelligence/articles?${query}`);
  assert.deepEqual(newsQuery(url("categories=crypto,macro&markets=BTC-PERP,ETH-PERP&limit=20")), {
    categories: "crypto,macro",
    markets: "BTC-PERP,ETH-PERP",
    source: undefined,
    since_ms: undefined,
    until_ms: undefined,
    before: undefined,
    limit: 20,
  });
  for (const bad of [
    "categories=crypto,gossip",
    "limit=0",
    "limit=51",
    "since_ms=-1",
    "since_ms=1e3",
    "until_ms=soon",
    "before=nope",
    "source=elsewhere",
    "markets=BTC-PERP,btc",
    "market=BTC-PERP",
    "other=1",
    "limit=1&limit=2",
  ])
    assert.equal(newsQuery(url(bad)), undefined, bad);
  const overview = (query: string) =>
    overviewQuery(new URL(`http://dexera.test/api/intelligence/overview?${query}`));
  assert.deepEqual(overview("start_ms=1000&end_ms=2000"), { start_ms: 1000, end_ms: 2000 });
  for (const bad of [
    "",
    "window=day",
    "start_ms=1000",
    "start_ms=-1&end_ms=2",
    "start_ms=1&end_ms=2&x=3",
  ])
    assert.equal(overview(bad), undefined, bad);
});
