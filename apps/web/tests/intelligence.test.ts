import assert from "node:assert/strict";
import { test } from "node:test";
import type { NewsArticle, NewsCursor } from "@dexera/api-client";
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
import { withNewest } from "../src/features/intelligence/news-list";
import { byStories, matching } from "../src/features/intelligence/rank";
import {
  DEFAULT_INTELLIGENCE_VIEW,
  type IntelligenceView,
  parseIntelligenceView,
  serializeIntelligenceView,
} from "../src/lib/intelligence-view";
import {
  calendarQuery,
  newsQuery,
  overviewQuery,
  positioningQuery,
} from "../src/lib/server/intelligence";
import { HOUR_MS } from "../src/lib/time";

test("the Intelligence view's cookie keeps the tab, filters, rows and chosen markets", () => {
  const view: IntelligenceView = {
    tab: "positioning",
    categories: ["central_banks", "macro"],
    markets: ["PAXG-PERP", "BTC-PERP"],
    rows: "scan",
    cards: ["SOL-PERP"],
    hideQuiet: true,
    futures: "gold",
    seasonal: "ETH-PERP",
  };
  assert.deepEqual(parseIntelligenceView(serializeIntelligenceView(view)), view);
  assert.deepEqual(
    parseIntelligenceView(serializeIntelligenceView(DEFAULT_INTELLIGENCE_VIEW)),
    DEFAULT_INTELLIGENCE_VIEW,
  );
});

test("a malformed Intelligence cookie falls back field by field", () => {
  // An older version starts over.
  for (const value of [
    undefined,
    "",
    "5~feed~macro~BTC-PERP~read~_~show~gold~ETH-PERP~30",
    "garbage",
  ])
    assert.deepEqual(parseIntelligenceView(value), DEFAULT_INTELLIGENCE_VIEW);
  assert.deepEqual(
    parseIntelligenceView("6~sources~gossip~DOGE~tiny~_~show~cocoa~PURR-PERP"),
    DEFAULT_INTELLIGENCE_VIEW,
  );
  // Markets the API does not read news for, and repeats, are dropped one by one.
  assert.deepEqual(
    parseIntelligenceView("6~feed~macro,gossip,macro~PURR/USDC,ETH-PERP~scan~_~show").markets,
    ["ETH-PERP"],
  );
  assert.deepEqual(parseIntelligenceView("6~feed~macro,gossip,macro~_~scan~_~show").categories, [
    "macro",
  ]);
});

test("calendar queries are checked for shape before they reach the API", () => {
  const url = (query: string) => new URL(`http://dexera.test/api/intelligence/calendar?${query}`);
  assert.deepEqual(calendarQuery(url("start_ms=1000&end_ms=2000")), {
    start_ms: 1000,
    end_ms: 2000,
  });
  for (const query of ["start_ms=1000", "start_ms=1&end_ms=x", "start_ms=1&end_ms=2&end_ms=3"])
    assert.equal(calendarQuery(url(query)), undefined);
});

test("positioning reads now, or as of a moment given in milliseconds", () => {
  const url = (query: string) =>
    new URL(`http://dexera.test/api/intelligence/positioning?${query}`);
  assert.deepEqual(positioningQuery(url("")), { as_of_ms: undefined });
  assert.deepEqual(positioningQuery(url("as_of_ms=1000")), { as_of_ms: 1000 });
  for (const query of ["as_of_ms=soon", "as_of_ms=-1", "as_of_ms=1&as_of_ms=2", "market=gold"])
    assert.equal(positioningQuery(url(query)), undefined);
});

test("news queries are checked for shape before they reach the API", () => {
  const url = (query: string) => new URL(`http://dexera.test/api/intelligence/articles?${query}`);
  const day = "since_ms=1000&until_ms=2000";
  assert.deepEqual(
    newsQuery(url(`${day}&categories=crypto,macro&markets=BTC-PERP,ETH-PERP&limit=20`)),
    {
      categories: "crypto,macro",
      markets: "BTC-PERP,ETH-PERP",
      source: undefined,
      since_ms: 1000,
      until_ms: 2000,
      before: undefined,
      limit: 20,
    },
  );
  for (const bad of [
    "",
    "since_ms=1000",
    "until_ms=2000",
    "since_ms=-1&until_ms=2000",
    "since_ms=1e3&until_ms=2000",
    "since_ms=1000&until_ms=soon",
    `${day}&categories=crypto,gossip`,
    `${day}&limit=0`,
    `${day}&limit=51`,
    `${day}&before=nope`,
    `${day}&source=elsewhere`,
    `${day}&markets=BTC-PERP,btc`,
    `${day}&market=BTC-PERP`,
    `${day}&other=1`,
    `${day}&limit=1&limit=2`,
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

/** A made-up story published at minute `at`, known by it. */
const story = (at: number) =>
  ({ id: at.toString(16).padStart(32, "0"), published_at_ms: at * 60_000 }) as NewsArticle;
const ids = (articles: NewsArticle[]) =>
  articles.map((article) => article.published_at_ms / 60_000);
const OLDER = "older" as NewsCursor;
const NEWER = "newer" as NewsCursor;

test("a refresh adds the newest stories and keeps the older pages loaded", () => {
  // Two pages were loaded: minutes 9 to 6, then 5 to 2.
  const shown = { articles: [9, 8, 7, 6, 5, 4, 3, 2].map(story), next: OLDER };
  const merged = withNewest(shown, { articles: [11, 10, 9, 8].map(story), next: NEWER });
  assert.deepEqual(ids(merged.articles), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  assert.equal(merged.next, OLDER);
  // Nothing new keeps the very same list.
  assert.equal(withNewest(shown, { articles: [9, 8, 7, 6].map(story), next: NEWER }), shown);
  // So much arrived that the newest page does not reach the list: it replaces it.
  const ahead = withNewest(shown, { articles: [20, 19, 18, 17].map(story), next: NEWER });
  assert.deepEqual(ids(ahead.articles), [20, 19, 18, 17]);
  assert.equal(ahead.next, NEWER);
  // A whole day on one page always reaches it.
  const whole = withNewest(shown, { articles: [12].map(story) });
  assert.deepEqual(ids(whole.articles).slice(0, 2), [12, 9]);
  // An empty day takes the first page as it is.
  const empty = withNewest({ articles: [], next: null }, { articles: [1].map(story), next: NEWER });
  assert.deepEqual([ids(empty.articles), empty.next], [[1], NEWER]);
});
