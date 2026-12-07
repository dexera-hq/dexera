"use client";

import { isOneOf } from "@dexera/api-client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useToday } from "@/components/arc/calendar/calendar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { Loading } from "@/components/loading/loading";
import {
  INTELLIGENCE_TABS,
  type IntelligenceTab,
  type IntelligenceView,
  saveIntelligenceView,
} from "@/lib/intelligence-view";
import { sameDay } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { fetchOverview } from "./api";
import { firstDay, spanOf } from "./day";
import { DayPicker } from "./day-picker";
import { Feed } from "./feed";
import { MarketChips, TopicChips } from "./filters";
import styles from "./intelligence.module.css";
import { MarketPulses, MarketSample, TopicPulses, TopicSample } from "./pulse";
import { useNews } from "./use-news";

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
          <Loading loading label="Loading news" sample={<MarketSample />}>
            {() => null}
          </Loading>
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

  const news = useNews({ span, category: view.category, market: view.market });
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

  const filtered = view.category !== null || view.market !== null;
  const clearFilters = () => change({ category: null, market: null });
  const counts = overview.state.kind === "ready" ? overview.state.data : null;
  const heading = isToday ? "Today" : longDay.format(day);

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
          state={news.state}
          heading={heading}
          isToday={isToday}
          rows={view.rows}
          onRowsChange={(rows) => change({ rows })}
          filtered={filtered}
          filters={
            <div className={styles.filters}>
              <TopicChips
                overview={counts}
                value={view.category}
                onChange={(category) => change({ category })}
              />
              <MarketChips
                overview={counts}
                value={view.market}
                onChange={(market) => change({ market })}
              />
            </div>
          }
          onLoadMore={news.loadMore}
          onRetry={news.reload}
          onClearFilters={clearFilters}
        />
      </TabsContent>

      <TabsContent value="markets" className={styles.panel}>
        <p className={styles.panelLede}>
          Markets the day's stories may move, and which way they lean.
        </p>
        <FetchedView
          state={overview.state}
          label="Loading markets"
          sample={<MarketSample />}
          onRetry={overview.reload}
        >
          {(data) => (
            <MarketPulses
              overview={data}
              now={now}
              onPick={(market) => change({ tab: "feed", market, category: null })}
            />
          )}
        </FetchedView>
      </TabsContent>

      <TabsContent value="topics" className={styles.panel}>
        <p className={styles.panelLede}>What the news was about, hour by hour.</p>
        <FetchedView
          state={overview.state}
          label="Loading topics"
          sample={<TopicSample />}
          onRetry={overview.reload}
        >
          {(data) => (
            <TopicPulses
              overview={data}
              now={now}
              onPick={(category) => change({ tab: "feed", category, market: null })}
            />
          )}
        </FetchedView>
      </TabsContent>
    </Tabs>
  );
}
