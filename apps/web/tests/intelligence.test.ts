import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  API_ERRORS,
  API_LIMITS,
  type CalendarEvent,
  type InstrumentId,
  type NewsArticle,
  type NewsCursor,
} from "@dexera/api-client";
import {
  buildEraPrompt,
  eraQuestions,
  explainEvent,
} from "../src/features/intelligence/calendar-guide";
import {
  COUNTRY_NAMES,
  calendarFiltered,
  calendarRequest,
  defaultFilters,
  flagSrc,
  formatSurprise,
  NO_FIGURE,
  printText,
} from "../src/features/intelligence/calendar-model";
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
import { across, cellsIn } from "../src/features/intelligence/grid";
import { sideOf, sideOfDirection, storyCount } from "../src/features/intelligence/labels";
import {
  DEFAULT_LAYOUT,
  hiddenModules,
  type IntelligenceLayout,
  isDefaultLayout,
  isModuleId,
  isTall,
  isWide,
  LAYOUT_VERSION,
  layoutOf,
  layoutReducer,
  MODULE_IDS,
  MODULE_SIZES,
  moved,
  parseLayout,
  resized,
  SIZE_SPAN,
  serializeLayout,
  shownModules,
  sizeOf,
  toggled,
} from "../src/features/intelligence/layout-model";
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
import { placeHref, placeOf, placeQuery, SECTIONS } from "../src/features/intelligence/sections";
import { terminalAskHref } from "../src/lib/assistant-handoff";
import {
  DEFAULT_INTELLIGENCE_VIEW,
  DEFAULT_MARKET,
  type IntelligenceView,
  marketOrDefault,
  NEWS_MARKETS,
  parseIntelligenceView,
  patchIntelligenceView,
  serializeIntelligenceView,
} from "../src/lib/intelligence-view";
import {
  calendarQuery,
  isEconomicEventId,
  newsQuery,
  positioningQuery,
  spanQuery,
} from "../src/lib/server/intelligence";
import { intelligenceRoute } from "../src/lib/server/intelligence-route";
import { addMonths, HOUR_MS, startOfWeek } from "../src/lib/time";

test("the Intelligence view's cookie keeps the filters, rows, news view, futures and calendar prefs", () => {
  const view: IntelligenceView = {
    categories: ["central_banks", "macro"],
    rows: "read",
    news: "topics",
    hideQuiet: true,
    futures: "gold",
    calendar: {
      view: "month",
      range: "day",
      countries: ["US", "GB"],
      importance: ["high"],
      sectors: ["prices", "jobs"],
      crypto: false,
    },
  };
  assert.deepEqual(parseIntelligenceView(serializeIntelligenceView(view)), view);
  assert.deepEqual(
    parseIntelligenceView(serializeIntelligenceView(DEFAULT_INTELLIGENCE_VIEW)),
    DEFAULT_INTELLIGENCE_VIEW,
  );
});

test("a view patch merges the calendar's fields into its own", () => {
  const next = patchIntelligenceView(DEFAULT_INTELLIGENCE_VIEW, {
    rows: "read",
    calendar: { range: "day" },
  });
  assert.equal(next.rows, "read");
  assert.deepEqual(next.calendar, { ...DEFAULT_INTELLIGENCE_VIEW.calendar, range: "day" });
  assert.equal(patchIntelligenceView(next, { rows: "scan" }).calendar, next.calendar);
});

test("the calendar is filtered only away from how it opens, in any order", () => {
  const prefs = DEFAULT_INTELLIGENCE_VIEW.calendar;
  assert.equal(calendarFiltered(prefs, ""), false);
  assert.equal(calendarFiltered({ ...prefs, importance: ["medium", "high"] }, ""), false);
  assert.equal(calendarFiltered({ ...prefs, ...defaultFilters(), view: "month" }, "  "), false);
  assert.equal(calendarFiltered({ ...prefs, importance: ["high"] }, ""), true);
  assert.equal(calendarFiltered({ ...prefs, countries: ["US"] }, ""), true);
  assert.equal(calendarFiltered({ ...prefs, crypto: false }, ""), true);
  assert.equal(calendarFiltered(prefs, "cpi"), true);
});

test("the calendar request leaves out lists that pick every value", () => {
  const start = new Date(1000);
  const end = new Date(2000);
  const prefs = DEFAULT_INTELLIGENCE_VIEW.calendar;
  assert.deepEqual(calendarRequest({ ...prefs, countries: [], importance: [] }, start, end), {
    start_ms: 1000,
    end_ms: 2000,
    include_crypto: true,
  });
  assert.deepEqual(
    calendarRequest(
      { ...prefs, countries: ["US"], importance: ["high", "medium", "low"], sectors: ["jobs"] },
      start,
      end,
    ),
    { start_ms: 1000, end_ms: 2000, countries: "US", sectors: "jobs", include_crypto: true },
  );
  assert.equal(calendarRequest(prefs, start, end).importance, "high,medium");
});

test("a malformed Intelligence cookie falls back field by field", () => {
  // An older version starts over.
  for (const value of [
    undefined,
    "",
    "9~macro~read~stories~show~gold",
    "8~feed~macro~BTC-PERP~read~_~show~gold~ETH-PERP",
    "garbage",
  ])
    assert.deepEqual(parseIntelligenceView(value), DEFAULT_INTELLIGENCE_VIEW);
  assert.deepEqual(parseIntelligenceView("10~gossip~tiny~maps~show~cocoa~grid~decade~_~_~_~yes"), {
    ...DEFAULT_INTELLIGENCE_VIEW,
    calendar: { ...DEFAULT_INTELLIGENCE_VIEW.calendar, countries: [], importance: [] },
  });
  // Topics the API does not know, and repeats, are dropped one by one.
  assert.deepEqual(
    parseIntelligenceView("10~macro,gossip,macro~scan~stories~show~gold").categories,
    ["macro"],
  );
});

test("the address names the section and the market every module follows", () => {
  const params = (query: string) => new URLSearchParams(query);
  assert.deepEqual(placeOf(params("")), { section: "overview", market: null });
  assert.deepEqual(placeOf(params("view=funding&market=ETH-PERP")), {
    section: "funding",
    market: "ETH-PERP",
  });
  // Anything unknown is the overview of every market.
  assert.deepEqual(placeOf(params("view=feed&market=PURR%2FUSDC")), {
    section: "overview",
    market: null,
  });
  assert.equal(placeHref({ section: "overview", market: null }), "/dashboard/intelligence");
  assert.equal(
    placeHref({ section: "calendar", market: "BTC-PERP" }),
    "/dashboard/intelligence?view=calendar&market=BTC-PERP",
  );
  for (const section of SECTIONS)
    assert.deepEqual(placeOf(params(placeQuery({ section, market: "SOL-PERP" }).toString())), {
      section,
      market: "SOL-PERP",
    });
});

const order = (layout: IntelligenceLayout) => layout.modules.map((slot) => slot.id);

test("the layout moves, steps, resizes, hides, shows and resets its modules", () => {
  let layout = DEFAULT_LAYOUT;
  assert.equal(new Set(order(layout)).size, MODULE_IDS.length);

  // A drag puts the module where the one it is over was.
  layout = layoutReducer(layout, { type: "move", id: "calendar", over: "news" });
  assert.deepEqual(order(layout).slice(0, 2), ["calendar", "news"]);
  layout = layoutReducer(layout, { type: "move", id: "calendar", over: "seasonality" });
  assert.equal(order(layout).at(-1), "calendar");

  // A step skips hidden modules, and a step past either end changes nothing.
  layout = layoutReducer(DEFAULT_LAYOUT, { type: "hide", id: "outlook" });
  assert.deepEqual(
    shownModules(layout)
      .map((slot) => slot.id)
      .slice(0, 2),
    ["news", "positioning"],
  );
  const stepped = layoutReducer(layout, { type: "step", id: "positioning", by: -1 });
  assert.deepEqual(
    shownModules(stepped)
      .map((slot) => slot.id)
      .slice(0, 2),
    ["positioning", "news"],
  );
  assert.equal(layoutReducer(stepped, { type: "step", id: "positioning", by: -1 }), stepped);
  assert.equal(layoutReducer(layout, { type: "hide", id: "outlook" }), layout);

  // Sizes snap to the four spans.
  layout = layoutReducer(layout, { type: "resize", id: "funding", size: "large" });
  assert.equal(layout.modules.find((slot) => slot.id === "funding")?.size, "large");
  assert.equal(sizeOf(2, 2), "large");
  assert.equal(sizeOf(1, 2), "tall");
  assert.equal(sizeOf(3, 1), "wide");
  assert.equal(sizeOf(0, 0), "small");
  for (const size of MODULE_SIZES) {
    assert.equal(sizeOf(SIZE_SPAN[size].columns, SIZE_SPAN[size].rows), size);
    // Turning either way twice comes back to the same size.
    assert.equal(toggled(toggled(size, "columns"), "columns"), size);
    assert.equal(toggled(toggled(size, "rows"), "rows"), size);
    assert.equal(isWide(size), SIZE_SPAN[size].columns === 2);
    assert.equal(isTall(size), SIZE_SPAN[size].rows === 2);
  }
  assert.equal(resized("small", { columns: 2 }), "wide");
  assert.equal(resized("large", { rows: 1 }), "wide");
  assert.equal(resized("tall", {}), "tall");
  assert.equal(toggled("wide", "rows"), "large");
  assert.equal(toggled("wide", "columns"), "small");

  // Adding a hidden module back puts it last, and adding one shown changes nothing.
  layout = layoutReducer(layout, { type: "add", id: "outlook" });
  assert.deepEqual(layout.modules.at(-1), { id: "outlook", size: "wide", hidden: false });
  assert.equal(layoutReducer(layout, { type: "add", id: "outlook" }), layout);
  assert.equal(isDefaultLayout(layout), false);
  assert.equal(layoutReducer(layout, { type: "reset" }), DEFAULT_LAYOUT);
  assert.equal(isDefaultLayout(DEFAULT_LAYOUT), true);
});

test("layout helpers reorder, list the hidden and know a module id", () => {
  assert.deepEqual(moved(["a", "b", "c", "d"], 0, 2), ["b", "c", "a", "d"]);
  assert.deepEqual(moved(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
  assert.deepEqual(moved(["a", "b"], 5, 0), ["a", "b"]);
  const hidden = layoutReducer(layoutReducer(DEFAULT_LAYOUT, { type: "hide", id: "funding" }), {
    type: "hide",
    id: "news",
  });
  assert.deepEqual(hiddenModules(hidden), ["news", "funding"]);
  assert.deepEqual(hiddenModules(DEFAULT_LAYOUT), []);
  for (const id of MODULE_IDS) assert.equal(isModuleId(id), true);
  assert.equal(isModuleId("overview"), false);
  assert.equal(isModuleId(3), false);
});

test("grid lengths round to whole cells, between one and the most", () => {
  assert.equal(across(1, 300, 16), 300);
  assert.equal(across(2, 300, 16), 616);
  assert.equal(cellsIn(616, 300, 16, 2), 2);
  assert.equal(cellsIn(450, 300, 16, 2), 1);
  assert.equal(cellsIn(470, 300, 16, 2), 2);
  assert.equal(cellsIn(2000, 300, 16, 2), 2);
  assert.equal(cellsIn(10, 300, 16, 2), 1);
  // A grid of one column never offers two.
  assert.equal(cellsIn(616, 300, 16, 1), 1);
});

test("modules showing one market show the first tracked one when none is followed", () => {
  assert.equal(DEFAULT_MARKET, NEWS_MARKETS[0]);
  assert.equal(marketOrDefault(null), DEFAULT_MARKET);
  const other = NEWS_MARKETS[1]!;
  assert.equal(marketOrDefault(other), other);
});

test("a saved layout reads back, and a corrupt one is repaired or replaced by the default", () => {
  const custom = layoutReducer(
    layoutReducer(DEFAULT_LAYOUT, { type: "move", id: "funding", over: "news" }),
    { type: "hide", id: "calendar" },
  );
  assert.deepEqual(parseLayout(serializeLayout(custom)), custom);

  // Nothing stored, text that is not JSON, the wrong shape, a later version or no module at all.
  for (const stored of [
    null,
    "",
    "{",
    "[]",
    '"news"',
    '{"modules":[]}',
    '{"version":"1","modules":[{"id":"news"}]}',
    '{"version":2,"modules":[{"id":"news","size":"small","hidden":false}]}',
    '{"version":1,"modules":{}}',
    '{"version":1,"modules":[{"id":"gossip","size":"small","hidden":false}]}',
  ])
    assert.deepEqual(parseLayout(stored), DEFAULT_LAYOUT, String(stored));

  // Unknown and repeated modules are dropped, a bad size takes its default, a missing module joins
  // at the end at its default size and a hidden flag is only ever true.
  const repaired = parseLayout(
    JSON.stringify({
      version: 1,
      modules: [
        { id: "calendar", size: "huge", hidden: "yes" },
        { id: "gossip", size: "small", hidden: false },
        { id: "funding", size: "tall", hidden: true },
        { id: "funding", size: "small", hidden: false },
        "news",
      ],
    }),
  );
  assert.deepEqual(repaired.modules.slice(0, 2), [
    { id: "calendar", size: "wide", hidden: false },
    { id: "funding", size: "tall", hidden: true },
  ]);
  assert.deepEqual(new Set(order(repaired)), new Set(MODULE_IDS));
  assert.deepEqual(
    repaired.modules.slice(2).map((slot) => slot.id),
    order(DEFAULT_LAYOUT).filter((id) => id !== "calendar" && id !== "funding"),
  );
});

test("an older saved layout is migrated, and one without a migration starts over", () => {
  const older = { version: 0, order: ["funding", "news"], small: ["news"] };
  const migrations = {
    0: (document: Record<string, unknown>) => ({
      version: 1,
      modules: (document.order as string[]).map((id) => ({
        id,
        size: (document.small as string[]).includes(id) ? "small" : "wide",
        hidden: false,
      })),
    }),
  };
  const migrated = layoutOf(older, migrations);
  assert.deepEqual(migrated?.modules.slice(0, 2), [
    { id: "funding", size: "wide", hidden: false },
    { id: "news", size: "small", hidden: false },
  ]);
  assert.equal(migrated?.version, LAYOUT_VERSION);
  assert.equal(layoutOf(older), null);
  assert.deepEqual(parseLayout(JSON.stringify(older)), DEFAULT_LAYOUT);
});

test("calendar queries and economic event ids are checked before they reach the API", () => {
  const url = (query: string) => new URL(`http://dexera.test/api/intelligence/calendar?${query}`);
  assert.deepEqual(
    calendarQuery(
      url(
        "start_ms=1000&end_ms=2000&countries=us,gb&importance=high,medium&sectors=prices&include_crypto=false",
      ),
    ),
    {
      start_ms: 1000,
      end_ms: 2000,
      countries: "US,GB",
      importance: "high,medium",
      sectors: "prices",
      include_crypto: false,
    },
  );
  for (const query of [
    "start_ms=1000&end_ms=2000&countries=USA",
    "start_ms=1000&end_ms=2000&importance=extreme",
    "start_ms=1000&end_ms=2000&sectors=unknown",
    "start_ms=1000&end_ms=2000&include_crypto=maybe",
  ]) {
    assert.equal(calendarQuery(url(query)), undefined, query);
  }
  assert.equal(isEconomicEventId("a:840030001"), true);
  assert.equal(isEconomicEventId("b:gb:monthly-gdp-mom"), true);
  assert.equal(isEconomicEventId("../bad"), false);
  assert.equal(isEconomicEventId(""), false);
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

test("every named economic calendar country has a carried SVG flag on disk", () => {
  const publicDir = resolve(import.meta.dirname, "../public");
  for (const code of Object.keys(COUNTRY_NAMES)) {
    const src = flagSrc(code);
    assert.equal(src, `/assets/flags/${code.toLowerCase()}.svg`);
    assert.equal(existsSync(resolve(publicDir, src.slice(1))), true, `Missing flag for ${code}`);
  }
  assert.equal(flagSrc("CRYPTO"), null);
  assert.equal(flagSrc("ZZ"), null);
});

test("beginner calendar guides, context-aware surprises and Era prompts read clearly", () => {
  const cpiEvent: CalendarEvent = {
    id: "econ-us-cpi",
    kind: "economic_release",
    importance: "high",
    at_ms: Date.UTC(2026, 11, 11, 13, 30),
    markets: ["BTC-PERP" as InstrumentId, "ETH-PERP" as InstrumentId],
    tentative: false,
    approximate_time: false,
    economic: {
      event_id: "b:us:cpi-mom",
      title: "CPI m/m",
      country: "US",
      currency: "USD",
      sector: "prices",
      event_type: "indicator",
      period_ms: Date.UTC(2026, 10, 1),
      unit: "percent",
      multiplier: "none",
      digits: 1,
      actual: 0.4,
      forecast: 0.2,
      previous: 0.2,
      surprise: "above",
      revision: 0,
    },
  };
  const cpiGuide = explainEvent(cpiEvent);
  assert.match(cpiGuide.measures, /inflation/i);
  assert.match(cpiGuide.reaction, /crypto|risk assets/i);

  const percent = { unit: "percent", multiplier: "none", digits: 1 } as const;
  const cpi = { ...percent, sector: "prices", title: "CPI m/m" } as const;
  assert.match(
    formatSurprise({ actual: 0.4, forecast: 0.2, surprise: "above" }, cpi) ?? "",
    /^Hotter than forecast \(\+0[.,]2%\)$/,
  );
  assert.match(
    formatSurprise({ actual: 0.1, forecast: 0.2, surprise: "below" }, cpi) ?? "",
    /^Cooler than forecast \(-0[.,]1%\)$/,
  );
  assert.match(
    formatSurprise(
      { actual: 4.3, forecast: 4.1, surprise: "above" },
      { ...percent, sector: "jobs", title: "Unemployment Rate" },
    ) ?? "",
    /^Above forecast \(\+0[.,]2%\) · softer jobs$/,
  );
  assert.match(
    formatSurprise(
      { actual: 0.5, forecast: 0.3, surprise: "above" },
      { ...percent, sector: "gdp", title: "GDP MoM" },
    ) ?? "",
    /^Stronger than forecast \(\+0[.,]2%\)$/,
  );

  // A revised previous figure shows, and keeps the figure it replaced; missing ones read as a dash.
  const revised = printText({ ...cpiEvent.economic!, previous: 0.2, revised_previous: 0.3 }, cpi);
  assert.match(revised.previous, /^0[.,]3%$/);
  assert.match(revised.unrevised ?? "", /^0[.,]2%$/);
  assert.equal(printText({ ...cpiEvent.economic!, actual: null }, cpi).actual, NO_FIGURE);
  assert.equal(printText(cpiEvent.economic!, cpi).unrevised, null);

  const prompt = buildEraPrompt(cpiEvent);
  assert.match(prompt, /CPI m\/m/);
  assert.match(prompt, /Hotter than forecast/);
  assert.match(prompt, /BTC/);
  assert.ok(prompt.length <= API_LIMITS.assistant_message_chars);
  assert.doesNotMatch(prompt, /\b(buy|sell|signal|long|short)\b/i);

  const asked = buildEraPrompt(cpiEvent, null, "How big was the surprise?");
  assert.match(asked, /^How big was the surprise\?\nAbout this calendar event:/);
  assert.match(asked, /CPI m\/m/);
  const released = eraQuestions(cpiEvent, true);
  assert.equal(released[0], "What does this print mean for BTC?");
  assert.notDeepEqual(eraQuestions(cpiEvent, false), released);

  assert.equal(
    terminalAskHref("ETH-PERP" as InstrumentId),
    "/dashboard/terminal?instrument=ETH-PERP",
  );
  assert.equal(terminalAskHref(undefined), "/dashboard/terminal?instrument=BTC-PERP");
});
