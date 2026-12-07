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
    category: "central_banks",
    market: "PAXG-PERP",
    rows: "scan",
  };
  assert.deepEqual(parseIntelligenceView(serializeIntelligenceView(view)), view);
  assert.deepEqual(
    parseIntelligenceView(serializeIntelligenceView(DEFAULT_INTELLIGENCE_VIEW)),
    DEFAULT_INTELLIGENCE_VIEW,
  );
});

test("a malformed Intelligence cookie falls back field by field", () => {
  // An older version starts over.
  for (const value of [undefined, "", "1~feed~day~_~_~_~compact", "garbage"])
    assert.deepEqual(parseIntelligenceView(value), DEFAULT_INTELLIGENCE_VIEW);
  assert.deepEqual(parseIntelligenceView("2~sources~gossip~DOGE~tiny"), DEFAULT_INTELLIGENCE_VIEW);
  // A market the API does not read news for is no filter.
  assert.equal(parseIntelligenceView("2~feed~_~PURR/USDC~scan").market, null);
});

test("news queries are checked for shape before they reach the API", () => {
  const url = (query: string) => new URL(`http://dexera.test/api/intelligence/articles?${query}`);
  assert.deepEqual(newsQuery(url("categories=crypto,macro&market=BTC-PERP&limit=20")), {
    categories: "crypto,macro",
    market: "BTC-PERP",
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
