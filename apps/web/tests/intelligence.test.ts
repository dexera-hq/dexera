import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bucketAt,
  dayHeading,
  hourStart,
  isAhead,
  shortDayName,
  spanOf,
  TODAY,
} from "../src/features/intelligence/day";
import { leanOf, storyCount } from "../src/features/intelligence/labels";
import { byStories, matching } from "../src/features/intelligence/rank";
import {
  DEFAULT_INTELLIGENCE_VIEW,
  type IntelligenceView,
  parseIntelligenceView,
  serializeIntelligenceView,
} from "../src/lib/intelligence-view";
import { newsQuery, overviewQuery } from "../src/lib/server/intelligence";
import { HOUR_MS } from "../src/lib/time";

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

test("a day runs from local midnight to the next and is named from today", () => {
  const today = new Date(2026, 11, 7, 15, 30);
  const span = spanOf(today);
  assert.equal(span.start, new Date(2026, 11, 7).getTime());
  assert.equal(span.end, new Date(2026, 11, 8).getTime());
  assert.equal(shortDayName(new Date(2026, 11, 7), today), TODAY);
  assert.equal(shortDayName(new Date(2026, 11, 6), today), "Yesterday");
  assert.match(shortDayName(new Date(2025, 11, 6), today), /2025/);
  assert.equal(dayHeading(new Date(2026, 11, 7), today), TODAY);
  assert.notEqual(dayHeading(new Date(2026, 11, 5), today), TODAY);
});

test("hours are counted from the day's start and found under a pointer", () => {
  const start = new Date(2026, 11, 7).getTime();
  assert.equal(hourStart(start, 3), start + 3 * HOUR_MS);
  assert.equal(isAhead(start, 3, start + 3 * HOUR_MS), false);
  assert.equal(isAhead(start, 4, start + 3 * HOUR_MS), true);
  // A 240 pixel box over 24 buckets: 10 pixels each, clamped at both ends.
  assert.equal(bucketAt(105, 100, 240, 24), 0);
  assert.equal(bucketAt(135, 100, 240, 24), 3);
  assert.equal(bucketAt(50, 100, 240, 24), 0);
  assert.equal(bucketAt(400, 100, 240, 24), 23);
  // A day the clocks go back on has 25.
  assert.equal(bucketAt(339, 100, 240, 25), 24);
});

test("counts read as stories, lean by their balance and rank busiest first", () => {
  assert.equal(storyCount(1), "1 story");
  assert.equal(storyCount(0), "0 stories");
  assert.equal(leanOf(2), "up");
  assert.equal(leanOf(-0.5), "down");
  assert.equal(leanOf(0), undefined);
  const items = [
    { id: "a", articles: 0 },
    { id: "b", articles: 2 },
    { id: "c", articles: 5 },
    { id: "d", articles: 0 },
  ];
  const { busy, quiet } = byStories(items);
  assert.deepEqual(
    busy.map((item) => item.id),
    ["c", "b"],
  );
  assert.deepEqual(
    quiet.map((item) => item.id),
    ["a", "d"],
  );
});

test("a search keeps the labels holding it, those starting with it first", () => {
  const labels = ["WETH", "BTC", "ETHFI", "SOL", "ETH"];
  const same = (label: string) => label;
  assert.deepEqual(matching(labels, same, " eth "), ["ETHFI", "ETH", "WETH"]);
  assert.deepEqual(matching(labels, same, ""), labels);
  assert.deepEqual(matching(labels, same, "xyz"), []);
});
