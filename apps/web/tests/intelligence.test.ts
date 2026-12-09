import assert from "node:assert/strict";
import { test } from "node:test";
import { API_ERRORS, type NewsArticle, type NewsCursor } from "@dexera/api-client";
import {
  crowdedSide,
  historyText,
  percentileText,
  weekStreakText,
} from "../src/features/intelligence/context-model";
import {
  bucketAt,
  dayHeading,
  hourStart,
  isAhead,
  nearDayName,
  shortDayName,
  spanOf,
  TODAY,
  TOMORROW,
  WEEKDAY_NAMES,
  weekName,
  YESTERDAY,
} from "../src/features/intelligence/day";
import { bucketRates, fundingStreakText } from "../src/features/intelligence/funding-model";
import { sideOf, sideOfDirection, storyCount } from "../src/features/intelligence/labels";
import {
  convictionOf,
  LEAN_SCORE,
  MAX_WEIGHT,
  reasonLabel,
  sidesOf,
  signedWeight,
} from "../src/features/intelligence/lean-model";
import { withNewest } from "../src/features/intelligence/news-list";
import { byStories, matching } from "../src/features/intelligence/rank";
import {
  DEFAULT_INTELLIGENCE_VIEW,
  type IntelligenceView,
  parseIntelligenceView,
  serializeIntelligenceView,
} from "../src/lib/intelligence-view";
import { newsQuery, positioningQuery, spanQuery } from "../src/lib/server/intelligence";
import { intelligenceRoute } from "../src/lib/server/intelligence-route";
import { addMonths, HOUR_MS, startOfWeek } from "../src/lib/time";

test("the Intelligence view's cookie keeps the tab, filters, rows and chosen markets", () => {
  const view: IntelligenceView = {
    tab: "funding",
    categories: ["central_banks", "macro"],
    markets: ["PAXG-PERP", "BTC-PERP"],
    rows: "read",
    cards: ["SOL-PERP"],
    hideQuiet: true,
    futures: "gold",
    seasonal: "ETH-PERP",
    funded: "SOL-PERP",
  };
  assert.deepEqual(parseIntelligenceView(serializeIntelligenceView(view)), view);
  assert.deepEqual(
    parseIntelligenceView(serializeIntelligenceView(DEFAULT_INTELLIGENCE_VIEW)),
    DEFAULT_INTELLIGENCE_VIEW,
  );
});

test("a malformed Intelligence cookie falls back field by field", () => {
  // An older version starts over.
  for (const value of [undefined, "", "7~feed~macro~BTC-PERP~read~_~show~gold~ETH-PERP", "garbage"])
    assert.deepEqual(parseIntelligenceView(value), DEFAULT_INTELLIGENCE_VIEW);
  assert.deepEqual(
    parseIntelligenceView("8~sources~gossip~DOGE~tiny~_~show~cocoa~PURR-PERP~PURR-PERP"),
    DEFAULT_INTELLIGENCE_VIEW,
  );
  // Markets the API does not read news for, and repeats, are dropped one by one.
  assert.deepEqual(
    parseIntelligenceView("8~feed~macro,gossip,macro~PURR/USDC,ETH-PERP~scan~_~show").markets,
    ["ETH-PERP"],
  );
  assert.deepEqual(parseIntelligenceView("8~feed~macro,gossip,macro~_~scan~_~show").categories, [
    "macro",
  ]);
});

test("span queries are checked for shape before they reach the API", () => {
  const url = (query: string) => new URL(`http://dexera.test/api/intelligence/calendar?${query}`);
  assert.deepEqual(spanQuery(url("start_ms=1000&end_ms=2000")), {
    start_ms: 1000,
    end_ms: 2000,
  });
  for (const query of [
    "",
    "window=day",
    "start_ms=1000",
    "start_ms=-1&end_ms=2",
    "start_ms=1&end_ms=x",
    "start_ms=1&end_ms=2&x=3",
    "start_ms=1&end_ms=2&end_ms=3",
  ])
    assert.equal(spanQuery(url(query)), undefined, query);
});

test("an Intelligence read that fails says so in its own domain's words", async () => {
  const failing = (domain: "news" | "context") =>
    intelligenceRoute(
      domain,
      () => {
        throw new Error("The API is unreachable");
      },
      async () => ({ ok: true as const, status: 200, data: null }),
    );
  for (const [domain, outage] of [
    ["news", API_ERRORS.news_unavailable],
    ["context", API_ERRORS.context_unavailable],
  ] as const) {
    const controller = new AbortController();
    controller.abort();
    // An aborted request goes unlogged, so the test prints nothing.
    const response = await failing(domain)(
      new Request("http://dexera.test/api/intelligence", { signal: controller.signal }),
      undefined,
    );
    assert.equal(response.status, outage.status);
    assert.deepEqual(await response.json(), { error: outage.error });
  }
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
});

test("a day runs from local midnight to the next and is named from today", () => {
  const today = new Date(2026, 11, 7, 15, 30);
  const span = spanOf(today);
  assert.equal(span.start, new Date(2026, 11, 7).getTime());
  assert.equal(span.end, new Date(2026, 11, 8).getTime());
  assert.equal(shortDayName(new Date(2026, 11, 7), today), TODAY);
  assert.equal(shortDayName(new Date(2026, 11, 6), today), YESTERDAY);
  assert.equal(nearDayName(new Date(2026, 11, 8), today), TOMORROW);
  assert.equal(nearDayName(new Date(2026, 11, 9), today), undefined);
  assert.match(shortDayName(new Date(2025, 11, 6), today), /2025/);
  assert.equal(dayHeading(new Date(2026, 11, 7), today), TODAY);
  assert.notEqual(dayHeading(new Date(2026, 11, 5), today), TODAY);
});

test("the calendar's board starts on a Monday and a month on keeps the day where it can", () => {
  // 1 December 2026 is a Tuesday.
  assert.equal(startOfWeek(new Date(2026, 11, 1, 9)).getTime(), new Date(2026, 10, 30).getTime());
  assert.equal(startOfWeek(new Date(2026, 10, 30)).getTime(), new Date(2026, 10, 30).getTime());
  assert.equal(addMonths(new Date(2026, 0, 31), 1).getTime(), new Date(2026, 1, 28).getTime());
  assert.equal(addMonths(new Date(2026, 11, 8), -1).getTime(), new Date(2026, 10, 8).getTime());
  assert.equal(WEEKDAY_NAMES.length, 7);
  assert.match(weekName(48), /^Week 49, \S+ 3$/);
});

test("positioning names its history and the crowded ends", () => {
  assert.equal(historyText(), "3 years");
  assert.equal(historyText(80), "80 weeks");
  assert.equal(crowdedSide(95), "up");
  assert.equal(crowdedSide(5), "down");
  assert.equal(crowdedSide(50), undefined);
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
  assert.equal(sideOf(2), "up");
  assert.equal(sideOf(-0.5), "down");
  assert.equal(sideOf(0), undefined);
  assert.equal(sideOf(null), undefined);
  assert.equal(sideOfDirection("down"), "down");
  assert.equal(sideOfDirection("mixed"), undefined);
  const items = [
    { id: "a", articles: 0 },
    { id: "b", articles: 2 },
    { id: "c", articles: 5 },
    { id: "d", articles: 0 },
  ];
  const { busy, quiet } = byStories(items, (item) => item.articles);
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

test("funding streaks read in hours, then days, and name who pays", () => {
  assert.equal(fundingStreakText({ side: "positive", hours: 1 }), "Longs paid 1 hour");
  assert.equal(fundingStreakText({ side: "negative", hours: 30 }), "Shorts paid 30 hours");
  assert.equal(fundingStreakText({ side: "positive", hours: 75 }), "Longs paid 3 days");
  assert.equal(fundingStreakText({ side: "flat", hours: 4 }), "Nobody paid");
});

test("positioning words its percentile and its run of weeks", () => {
  assert.equal(percentileText(82, "3 years"), "82nd percentile of 3 years");
  assert.equal(weekStreakText(3), "Rising 3 weeks");
  assert.equal(weekStreakText(-1), "Falling 1 week");
  assert.equal(weekStreakText(0), "Flat");
});

test("a lean's factors split by the way they pull, strongest first, and its conviction in bars", () => {
  assert.deepEqual([LEAN_SCORE, MAX_WEIGHT], [2, 3]);
  const factor = (kind: "news" | "funding" | "catalyst", weight: number) => ({
    kind,
    reason: "news_leaning" as const,
    direction: weight > 0 ? ("up" as const) : weight < 0 ? ("down" as const) : ("unclear" as const),
    strength: "low" as const,
    weight,
  });
  const sides = sidesOf([
    factor("news", 1),
    factor("funding", 3),
    factor("news", -2),
    factor("catalyst", 0),
  ]);
  assert.deepEqual(
    sides.up.map((each) => each.weight),
    [3, 1],
  );
  assert.deepEqual([sides.upTotal, sides.downTotal, sides.shaping.length], [4, 2, 1]);
  assert.equal(reasonLabel(factor("news", -2)), "Today's stories lean down");
  assert.equal(signedWeight(2), "+2");
  assert.equal(signedWeight(-1), "-1");
  assert.deepEqual(convictionOf(60, 60), { from: 2 / 3, bars: 3, word: "Firm" });
  assert.equal(convictionOf(20, 60).bars, 2);
  assert.equal(convictionOf(1, 60).word, "Weak");
  assert.deepEqual(convictionOf(0, 60), { bars: 0, word: "None" });
});

test("funding's chart averages whole buckets back from the latest hour, skipping gaps", () => {
  const history = { start_ms: 0, step_ms: HOUR_MS, apr_pct: [1, 2, null, 4, 5, 6, null, null] };
  // Two days asked of eight hours: all of them, in fours ending at the latest.
  assert.deepEqual(bucketRates(history, 2, 4), [
    { at: 0, value: 7 / 3 },
    { at: 4 * HOUR_MS, value: 5.5 },
  ]);
  // Hourly, the empty hours drop out.
  assert.equal(bucketRates(history, 2, 1).length, 5);
  // A bucket of nothing but gaps is left out, and a span never reaches before the first hour.
  assert.deepEqual(bucketRates({ ...history, apr_pct: [null, null, 3] }, 1, 2), [
    { at: HOUR_MS, value: 3 },
  ]);
});
