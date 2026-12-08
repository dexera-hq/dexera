"use client";

import { API_LIMITS, isOneOf, type NewsOverview, type OutlookOverview } from "@dexera/api-client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useToday } from "@/components/arc/calendar/calendar";
import { Switch } from "@/components/arc/switch/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import {
  INTELLIGENCE_TABS,
  type IntelligenceTab,
  type IntelligenceView,
  saveIntelligenceView,
} from "@/lib/intelligence-view";
import { sameDay } from "@/lib/time";
import { type Fetched, useFetched } from "@/lib/use-fetched";
import { fetchOutlook, fetchOverview } from "./api";
import { CalendarPanel, CalendarWaiting } from "./calendar";
import { dayHeading, firstDay, lastDay, spanOf, TODAY } from "./day";
import { DayPicker } from "./day-picker";
import { Feed } from "./feed";
import { MarketFilter, TopicFilter } from "./filters";
import styles from "./intelligence.module.css";
import { outlookByMarket } from "./outlook";
import { PositioningPanel, PositioningWaiting } from "./positioning";
import { MarketPulses, MarketSample } from "./pulse";
import { SeasonalityPanel, SeasonalityWaiting } from "./seasonality";
import { TopicMap, TopicMapSample } from "./topics";
import { type NewsState, useNews } from "./use-news";

const TABS: Record<IntelligenceTab, string> = {
  feed: "Feed",
  markets: "Markets",
  topics: "Topics",
  positioning: "Positioning",
  seasonality: "Seasonality",
  calendar: "Calendar",
};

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
  const day = chosen && today && !ahead && chosen > today ? today : chosen;
  const pick = useCallback(
    (next: Date) => setPicked(today && sameDay(next, today) ? null : next),
    [today],
  );

  return (
    <main className={styles.frame}>
      <div className={styles.page}>
        <header className={styles.header}>
          <div className={styles.heading}>
            <h1 className={styles.title}>Intelligence</h1>
            <p className={styles.lede}>
              The news, positioning and seasons behind the markets you trade.
            </p>
          </div>
          {today && day ? (
            <DayPicker
              day={day}
              today={today}
              first={firstDay(today)}
              last={ahead ? lastDay(today) : today}
              onChange={pick}
            />
          ) : null}
        </header>
        {today && day && chosen ? (
          // A new day starts the news views over; the calendar may look past today.
          <DayView
            key={(day > today ? today : day).getTime()}
            day={day > today ? today : day}
            calendarDay={chosen}
            today={today}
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
  view,
  change,
  onDay,
}: {
  /** The day the news and context tabs show, today at the latest. */
  day: Date;
  /** The day the calendar shows, which may be ahead. */
  calendarDay: Date;
  today: Date;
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
          first: firstDay(today),
          last: lastDay(today),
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

/** The three views of a day, with their tools. */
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

  return (
    <Tabs
      value={view.tab}
      onValueChange={(tab) => {
        if (isOneOf(INTELLIGENCE_TABS, tab)) change({ tab });
      }}
      className={styles.tabs}
    >
      <TabsList aria-label="Intelligence views">
        {INTELLIGENCE_TABS.map((tab) => (
          <TabsTrigger key={tab} value={tab}>
            {TABS[tab]}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="feed" className={styles.panel}>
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

      <TabsContent value="markets" className={styles.panel}>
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
              onPick={(market) => change({ tab: "feed", markets: [market], categories: [] })}
              onPositioning={(futures) => change({ tab: "positioning", futures })}
              onSeasonality={(seasonal) => change({ tab: "seasonality", seasonal })}
              onCalendar={(at) => {
                change({ tab: "calendar" });
                days?.onDay(at);
              }}
            />
          )}
        </FetchedView>
      </TabsContent>

      <TabsContent value="topics" className={styles.panel}>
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

      <TabsContent value="positioning" className={styles.panel}>
        {days ? (
          <PositioningPanel
            asOf={days.asOf}
            market={view.futures}
            onMarket={(futures) => change({ futures })}
          />
        ) : (
          <PositioningWaiting />
        )}
      </TabsContent>

      <TabsContent value="seasonality" className={styles.panel}>
        {days ? (
          <SeasonalityPanel
            day={days.day}
            isToday={isToday}
            market={view.seasonal}
            onMarket={(seasonal) => change({ seasonal })}
          />
        ) : (
          <SeasonalityWaiting />
        )}
      </TabsContent>

      <TabsContent value="calendar" className={styles.panel}>
        {days ? (
          <CalendarPanel
            day={days.calendarDay}
            today={days.today}
            first={days.first}
            last={days.last}
            onDay={days.onDay}
          />
        ) : (
          <CalendarWaiting />
        )}
      </TabsContent>
    </Tabs>
  );
}
