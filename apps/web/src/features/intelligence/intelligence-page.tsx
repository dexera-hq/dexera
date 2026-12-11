"use client";

import { API_LIMITS, isOneOf, type NewsOverview, type OutlookOverview } from "@dexera/api-client";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useToday } from "@/components/arc/calendar/calendar";
import { Switch } from "@/components/arc/switch/switch";
import { Tabs, TabsContent, useTabsSelect } from "@/components/arc/tabs/tabs";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { LoadingSample } from "@/components/loading/loading";
import { GooeyNav, gooeyPanelId, gooeyTabId } from "@/components/rare/gooey-nav/gooey-nav";
import {
  INTELLIGENCE_TABS,
  type IntelligenceTab,
  type IntelligenceView,
  saveIntelligenceView,
} from "@/lib/intelligence-view";
import { sameDay } from "@/lib/time";
import { type Fetched, useFetched } from "@/lib/use-fetched";
import { matchesMedia, PHONE_LAYOUT, REDUCED_MOTION, useMedia } from "@/lib/use-media";
import { fetchOutlook, fetchOverview } from "./api";
import { CALENDAR_WAIT, CalendarPanel } from "./calendar";
import { outlookByMarket } from "./context-model";
import { dayHeading, firstDay, lastDay, spanOf, TODAY } from "./day";
import { DayPicker } from "./day-picker";
import { Feed } from "./feed";
import { MarketFilter, TopicFilter } from "./filters";
import { FUNDING_WAIT, FundingPanel } from "./funding";
import styles from "./intelligence.module.css";
import { POSITIONING_WAIT, PositioningPanel } from "./positioning";
import { MarketPulses, MarketSample } from "./pulse";
import { SEASONALITY_WAIT, SeasonalityPanel } from "./seasonality";
import { TopicMap, TopicMapSample } from "./topics";
import { type NewsState, useNews } from "./use-news";

const TABS = {
  feed: "Feed",
  markets: "Markets",
  topics: "Topics",
  positioning: "Positioning",
  funding: "Funding",
  seasonality: "Seasonality",
  calendar: "Calendar",
} satisfies Record<IntelligenceTab, string>;

const NAV_ITEMS = INTELLIGENCE_TABS.map((id) => ({ id, label: TABS[id] }));

/** How often today's stories and counts are read again. */
const REFRESH_MS = 5 * 60_000;

/** Intelligence: the day's market news by story, market and topic, with where speculators stand,
 *  how markets behave by season and what is scheduled. */
export function IntelligencePage({ initialView }: { initialView: IntelligenceView }) {
  const [view, setView] = useState(initialView);
  const change = useCallback((patch: Partial<IntelligenceView>) => {
    setView((current) => {
      const next = { ...current, ...patch };
      saveIntelligenceView(next);
      return next;
    });
  }, []);
  // The server does not know the reader's time zone, so the day is chosen once the page runs.
  // One day serves every tab. Only the calendar looks ahead: elsewhere a later day reads today.
  const today = useToday();
  const [picked, setPicked] = useState<Date | null>(null);
  const ahead = view.tab === "calendar";
  const chosen = picked ?? today;
  // The news and context tabs show today at the latest.
  const shown = chosen && today && chosen > today ? today : chosen;
  const first = today && firstDay(today);
  const last = today && lastDay(today);
  const pick = useCallback(
    (next: Date) => {
      setPicked(today && sameDay(next, today) ? null : next);
    },
    [today],
  );
  const pickFromHeader = useCallback(
    (next: Date) => {
      setPicked(today && sameDay(next, today) ? null : next);
      if (view.tab === "calendar" && view.calendarView === "table" && today) {
        const diff = Math.round((next.getTime() - today.getTime()) / 86_400_000);
        const range =
          diff === -1 ? "yesterday" : diff === 0 ? "today" : diff === 1 ? "tomorrow" : "day";
        change({ calendarRange: range });
      }
    },
    [today, view.tab, view.calendarView, change],
  );

  return (
    <main className={styles.frame}>
      <div className={styles.page}>
        <header className={styles.header}>
          <div className={styles.heading}>
            <h1 className={styles.title}>Intelligence</h1>
            <p className={styles.lede}>
              The news, positioning, funding and seasons behind the markets you trade.
            </p>
          </div>
          {today && chosen && shown && first && last ? (
            <DayPicker
              day={ahead ? chosen : shown}
              today={today}
              first={first}
              last={ahead ? last : today}
              onChange={pickFromHeader}
            />
          ) : null}
        </header>
        {today && chosen && shown && first && last ? (
          // A new day starts the news views over; the calendar may look past today.
          <DayView
            key={shown.getTime()}
            day={shown}
            calendarDay={chosen}
            today={today}
            first={first}
            last={last}
            view={view}
            change={change}
            onDay={pick}
          />
        ) : (
          // The tabs and their tools are there at once; only what they show waits for the day.
          <Panels view={view} change={change} data={WAITING} />
        )}
      </div>
    </main>
  );
}

/** The tabs for one day. */
function DayView({
  day,
  calendarDay,
  today,
  first,
  last,
  view,
  change,
  onDay,
}: {
  /** The day the news and context tabs show, today at the latest. */
  day: Date;
  /** The day the calendar shows, which may be ahead. */
  calendarDay: Date;
  today: Date;
  /** The earliest and latest days that can be picked. */
  first: Date;
  last: Date;
  view: IntelligenceView;
  change: (patch: Partial<IntelligenceView>) => void;
  onDay: (day: Date) => void;
}) {
  const isToday = sameDay(day, today);
  const span = useMemo(() => spanOf(day), [day]);
  const [now, setNow] = useState(() => Date.now());

  const news = useNews({ span, categories: view.categories, markets: view.markets });
  const overview = useFetched(
    (signal) => fetchOverview({ start_ms: span.start, end_ms: span.end }, signal),
    "We couldn't load the day's markets. Try again.",
  );
  // The outlook is about now, so only today's cards carry it.
  const outlook = useFetched(
    (signal) => (isToday ? fetchOutlook(signal) : Promise.resolve(null)),
    "Positioning and seasonality are unavailable right now.",
  );
  const { reload: reloadOverview } = overview;
  const { reload: reloadOutlook } = outlook;
  const { refresh: refreshNews } = news;
  // Today keeps filling in.
  useEffect(() => {
    if (!isToday) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      reloadOverview();
      reloadOutlook();
      refreshNews();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isToday, reloadOverview, reloadOutlook, refreshNews]);

  return (
    <Panels
      view={view}
      change={change}
      data={{
        news: news.state,
        overview: overview.state,
        outlook: outlook.state,
        now,
        isToday,
        heading: dayHeading(day, today),
        days: {
          day,
          calendarDay,
          today,
          first,
          last,
          asOf: isToday ? undefined : span.end,
          onDay,
        },
        onLoadMore: news.loadMore,
        onRetryNews: news.reload,
        onRetryOverview: overview.reload,
      }}
    />
  );
}

/** What the tabs show, loaded or still on its way. */
type PanelData = {
  news: NewsState;
  overview: Fetched<NewsOverview>;
  /** Today's outlook; null on another day. */
  outlook: Fetched<OutlookOverview | null>;
  now: number;
  isToday: boolean;
  /** The day shown, as the feed's heading says it. */
  heading: string;
  /** The days the context tabs show, unknown until the page runs. */
  days: {
    day: Date;
    calendarDay: Date;
    today: Date;
    first: Date;
    last: Date;
    /** The end of the day shown, or undefined for today. */
    asOf: number | undefined;
    onDay: (day: Date) => void;
  } | null;
  onLoadMore: () => void;
  onRetryNews: () => void;
  onRetryOverview: () => void;
};

const nothing = () => {};

/** Before the reader's day is known, which is today: everything loading. */
const WAITING: PanelData = {
  news: { kind: "loading" },
  overview: { kind: "loading" },
  outlook: { kind: "loading" },
  now: 0,
  isToday: true,
  heading: TODAY,
  days: null,
  onLoadMore: nothing,
  onRetryNews: nothing,
  onRetryOverview: nothing,
};

/** The views of a day, with their tools. */
function Panels({
  view,
  change,
  data,
}: {
  view: IntelligenceView;
  change: (patch: Partial<IntelligenceView>) => void;
  data: PanelData;
}) {
  const { news, overview, now, isToday, heading, days } = data;
  const filtered = view.categories.length > 0 || view.markets.length > 0;
  const clearFilters = () => change({ categories: [], markets: [] });
  const counts = overview.kind === "ready" ? overview.data : null;
  const outlook = data.outlook.kind === "ready" ? data.outlook.data : null;
  const prefix = useId();
  const panel = (tab: IntelligenceTab) => ({
    value: tab,
    id: gooeyPanelId(prefix, tab),
    "aria-labelledby": gooeyTabId(prefix, tab),
    className: styles.panel,
  });

  return (
    <Tabs
      value={view.tab}
      onValueChange={(tab) => {
        if (isOneOf(INTELLIGENCE_TABS, tab)) change({ tab });
      }}
      className={styles.tabs}
    >
      <ViewNav value={view.tab} prefix={prefix} />

      <TabsContent {...panel("feed")}>
        <Feed
          state={news}
          heading={heading}
          isToday={isToday}
          rows={view.rows}
          onRowsChange={(rows) => change({ rows })}
          filtered={filtered}
          filters={
            <>
              <TopicFilter
                overview={counts}
                value={view.categories}
                onChange={(categories) => change({ categories })}
              />
              <MarketFilter
                overview={counts}
                value={view.markets}
                onChange={(markets) => change({ markets })}
              />
            </>
          }
          onLoadMore={data.onLoadMore}
          onRetry={data.onRetryNews}
          onClearFilters={clearFilters}
        />
      </TabsContent>

      <TabsContent {...panel("markets")}>
        <div className={styles.panelBar}>
          <div className={styles.feedTools}>
            <MarketFilter
              name="Markets"
              everyMarket
              overview={counts}
              value={view.cards}
              onChange={(cards) => change({ cards })}
            />
            <Switch
              label="Hide quiet markets"
              checked={view.hideQuiet}
              onCheckedChange={(hideQuiet) => change({ hideQuiet })}
            />
          </div>
        </div>
        {isToday && data.outlook.kind === "error" ? (
          <p className={styles.panelNote}>{data.outlook.message}</p>
        ) : null}
        <FetchedView
          state={overview}
          label="Loading markets"
          sample={<MarketSample />}
          onRetry={data.onRetryOverview}
        >
          {(day) => (
            <MarketPulses
              overview={day}
              now={now}
              isToday={isToday}
              outlooks={outlookByMarket(outlook)}
              maxConfidence={outlook?.max_confidence ?? API_LIMITS.outlook_max_confidence}
              shown={view.cards}
              hideQuiet={view.hideQuiet}
              onShowAll={() => change({ cards: [], hideQuiet: false })}
              links={{
                stories: (market) => change({ tab: "feed", markets: [market], categories: [] }),
                positioning: (futures) => change({ tab: "positioning", futures }),
                seasonality: (seasonal) => change({ tab: "seasonality", seasonal }),
                funding: (funded) => change({ tab: "funding", funded }),
                calendar: (at) => {
                  change({ tab: "calendar", calendarRange: "day" });
                  days?.onDay(at);
                },
              }}
            />
          )}
        </FetchedView>
      </TabsContent>

      <TabsContent {...panel("topics")}>
        <p className={styles.panelLede}>What the news was about, and when.</p>
        <FetchedView
          state={overview}
          label="Loading topics"
          sample={<TopicMapSample />}
          onRetry={data.onRetryOverview}
        >
          {(day) => (
            <TopicMap
              overview={day}
              now={now}
              isToday={isToday}
              onPick={(category) => change({ tab: "feed", categories: [category], markets: [] })}
            />
          )}
        </FetchedView>
      </TabsContent>

      <TabsContent {...panel("positioning")}>
        {days ? (
          <PositioningPanel
            asOf={days.asOf}
            market={view.futures}
            onMarket={(futures) => change({ futures })}
          />
        ) : (
          <LoadingSample {...POSITIONING_WAIT} />
        )}
      </TabsContent>

      <TabsContent {...panel("funding")}>
        {days ? (
          <FundingPanel market={view.funded} onMarket={(funded) => change({ funded })} />
        ) : (
          <LoadingSample {...FUNDING_WAIT} />
        )}
      </TabsContent>

      <TabsContent {...panel("seasonality")}>
        {days ? (
          <SeasonalityPanel
            day={days.day}
            isToday={isToday}
            market={view.seasonal}
            onMarket={(seasonal) => change({ seasonal })}
          />
        ) : (
          <LoadingSample {...SEASONALITY_WAIT} />
        )}
      </TabsContent>

      <TabsContent {...panel("calendar")}>
        {days ? (
          <CalendarPanel
            day={days.calendarDay}
            today={days.today}
            first={days.first}
            last={days.last}
            prefs={{
              view: view.calendarView,
              range: view.calendarRange,
              countries: view.calendarCountries,
              importance: view.calendarImportance,
              sectors: view.calendarSectors,
              includeCrypto: view.calendarCrypto,
            }}
            onPrefs={(patch) =>
              change({
                ...(patch.view !== undefined ? { calendarView: patch.view } : {}),
                ...(patch.range !== undefined ? { calendarRange: patch.range } : {}),
                ...(patch.countries !== undefined ? { calendarCountries: patch.countries } : {}),
                ...(patch.importance !== undefined ? { calendarImportance: patch.importance } : {}),
                ...(patch.sectors !== undefined ? { calendarSectors: patch.sectors } : {}),
                ...(patch.includeCrypto !== undefined
                  ? { calendarCrypto: patch.includeCrypto }
                  : {}),
              })
            }
            onDay={days.onDay}
            onMarket={(market) => change({ tab: "feed", markets: [market], categories: [] })}
            onPositioning={() => change({ tab: "positioning" })}
          />
        ) : (
          <LoadingSample {...CALENDAR_WAIT} />
        )}
      </TabsContent>
    </Tabs>
  );
}

/** The tab list: Gooey on Arc's panels. On a phone it scrolls sideways, fading at the edges it
 *  can scroll toward, and keeps the chosen tab in view. */
function ViewNav({ value, prefix }: { value: IntelligenceTab; prefix: string }) {
  const select = useTabsSelect();
  const phone = useMedia(PHONE_LAYOUT, false);
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const update = () => {
      const max = node.scrollWidth - node.clientWidth;
      const left = node.scrollLeft > 1;
      const right = node.scrollLeft < max - 1;
      setEdges((was) => (was.left === left && was.right === right ? was : { left, right }));
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    node.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", update);
    };
  }, []);

  // The chosen tab scrolls into view, past the fade, once its gaps have opened.
  useEffect(() => {
    const node = scroller.current;
    const tab = node?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!node || !tab) return;
    const timer = window.setTimeout(() => {
      const frame = node.getBoundingClientRect();
      const item = tab.getBoundingClientRect();
      const fade = 32;
      const delta =
        item.left < frame.left + fade
          ? item.left - frame.left - fade
          : item.right > frame.right - fade
            ? item.right - frame.right + fade
            : 0;
      if (delta)
        node.scrollBy({
          left: delta,
          behavior: matchesMedia(REDUCED_MOTION) ? "instant" : "smooth",
        });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [value]);

  return (
    <div
      ref={scroller}
      className={styles.viewNav}
      data-left={edges.left || undefined}
      data-right={edges.right || undefined}
    >
      <GooeyNav
        label="Intelligence views"
        idPrefix={prefix}
        items={NAV_ITEMS}
        value={value}
        onValueChange={select}
        size={phone ? "sm" : "md"}
      />
    </div>
  );
}
