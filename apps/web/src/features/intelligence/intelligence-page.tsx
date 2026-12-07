"use client";

import { isOneOf, type NewsOverview } from "@dexera/api-client";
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
import { fetchOverview } from "./api";
import { firstDay, spanOf } from "./day";
import { DayPicker } from "./day-picker";
import { Feed } from "./feed";
import { MarketFilter, TopicFilter } from "./filters";
import styles from "./intelligence.module.css";
import { MarketPulses, MarketSample } from "./pulse";
import { TopicMap, TopicMapSample } from "./topics";
import { type NewsState, useNews } from "./use-news";

const TABS: Record<IntelligenceTab, string> = {
  feed: "Feed",
  markets: "Markets",
  topics: "Topics",
};

/** How often today's stories and counts are read again. */
const REFRESH_MS = 5 * 60_000;

const longDay = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
});

/** Intelligence: the day's market news, by story, market and topic. */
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
  const today = useToday();
  const [picked, setPicked] = useState<Date | null>(null);
  const day = picked ?? today;

  return (
    <main className={styles.frame}>
      <div className={styles.page}>
        <header className={styles.header}>
          <div className={styles.heading}>
            <h1 className={styles.title}>Intelligence</h1>
            <p className={styles.lede}>The news behind the markets you trade.</p>
          </div>
          {today && day ? (
            <DayPicker
              day={day}
              today={today}
              first={firstDay(today)}
              onChange={(next) => setPicked(sameDay(next, today) ? null : next)}
            />
          ) : null}
        </header>
        {today && day ? (
          // A new day starts every view over.
          <DayView key={day.getTime()} day={day} today={today} view={view} change={change} />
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
  today,
  view,
  change,
}: {
  day: Date;
  today: Date;
  view: IntelligenceView;
  change: (patch: Partial<IntelligenceView>) => void;
}) {
  const isToday = sameDay(day, today);
  const span = useMemo(() => spanOf(day), [day]);
  const [now, setNow] = useState(() => Date.now());

  const news = useNews({ span, categories: view.categories, markets: view.markets });
  const overview = useFetched(
    (signal) => fetchOverview({ start_ms: span.start, end_ms: span.end }, signal),
    "We couldn't load the day's markets. Try again.",
  );
  const { reload: reloadOverview } = overview;
  const { reload: reloadNews } = news;
  // Today keeps filling in.
  useEffect(() => {
    if (!isToday) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      reloadOverview();
      reloadNews();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isToday, reloadOverview, reloadNews]);

  return (
    <Panels
      view={view}
      change={change}
      data={{
        news: news.state,
        overview: overview.state,
        now,
        isToday,
        heading: isToday ? "Today" : longDay.format(day),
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
  now: number;
  isToday: boolean;
  /** The day shown, as the feed's heading says it. */
  heading: string;
  onLoadMore: () => void;
  onRetryNews: () => void;
  onRetryOverview: () => void;
};

const nothing = () => {};

/** Before the reader's day is known, which is today: everything loading. */
const WAITING: PanelData = {
  news: { kind: "loading" },
  overview: { kind: "loading" },
  now: 0,
  isToday: true,
  heading: "Today",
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
  const { news, overview, now, isToday, heading } = data;
  const filtered = view.categories.length > 0 || view.markets.length > 0;
  const clearFilters = () => change({ categories: [], markets: [] });
  const counts = overview.kind === "ready" ? overview.data : null;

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
          <p className={styles.panelLede}>
            Markets the day's stories may move, and which way they lean.
          </p>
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
        <FetchedView
          state={overview}
          label="Loading markets"
          sample={<MarketSample />}
          onRetry={data.onRetryOverview}
        >
          {(data) => (
            <MarketPulses
              overview={data}
              now={now}
              shown={view.cards}
              hideQuiet={view.hideQuiet}
              onShowAll={() => change({ cards: [], hideQuiet: false })}
              onPick={(market) => change({ tab: "feed", markets: [market], categories: [] })}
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
          {(data) => (
            <TopicMap
              overview={data}
              now={now}
              onPick={(category) => change({ tab: "feed", categories: [category], markets: [] })}
            />
          )}
        </FetchedView>
      </TabsContent>
    </Tabs>
  );
}
