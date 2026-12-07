import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_INTELLIGENCE_VIEW,
  type IntelligenceView,
  parseIntelligenceView,
  serializeIntelligenceView,
} from "../src/lib/intelligence-view";
import { newsQuery, overviewQuery } from "../src/lib/server/intelligence";

test("the Intelligence view's cookie keeps the tab, filters and layout", () => {
  const view: IntelligenceView = {
    tab: "markets",
    window: "week",
    category: "central_banks",
    market: "PAXG-PERP",
    source: "investinglive",
    density: "compact",
  };
  assert.deepEqual(parseIntelligenceView(serializeIntelligenceView(view)), view);
  assert.deepEqual(
    parseIntelligenceView(serializeIntelligenceView(DEFAULT_INTELLIGENCE_VIEW)),
    DEFAULT_INTELLIGENCE_VIEW,
  );
});

test("a malformed Intelligence cookie falls back field by field", () => {
  for (const value of [undefined, "", "2~feed", "garbage"])
    assert.deepEqual(parseIntelligenceView(value), DEFAULT_INTELLIGENCE_VIEW);
  assert.deepEqual(parseIntelligenceView("1~nope~month~gossip~DOGE~elsewhere~tiny"), {
    ...DEFAULT_INTELLIGENCE_VIEW,
  });
  // A market the API does not read news for is no filter.
  assert.equal(parseIntelligenceView("1~feed~day~_~PURR/USDC~_~compact").market, null);
});

test("news queries are checked for shape before they reach the API", () => {
  const url = (query: string) => new URL(`http://dexera.test/api/intelligence/articles?${query}`);
  assert.deepEqual(newsQuery(url("categories=crypto,macro&market=BTC-PERP&limit=20")), {
    categories: "crypto,macro",
    market: "BTC-PERP",
    source: undefined,
    since_ms: undefined,
    before: undefined,
    limit: 20,
  });
  for (const bad of [
    "categories=crypto,gossip",
    "limit=0",
    "limit=51",
    "since_ms=-1",
    "since_ms=1e3",
    "before=nope",
    "source=elsewhere",
    "other=1",
    "limit=1&limit=2",
  ])
    assert.equal(newsQuery(url(bad)), undefined, bad);
  const overview = (query: string) =>
    overviewQuery(new URL(`http://dexera.test/api/intelligence/overview?${query}`));
  assert.deepEqual(overview(""), { window: "day" });
  assert.deepEqual(overview("window=week"), { window: "week" });
  assert.equal(overview("window=month"), undefined);
});
