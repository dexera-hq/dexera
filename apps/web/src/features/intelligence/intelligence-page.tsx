"use client";

import {
  API_ENUMS,
  type InstrumentId,
  isOneOf,
  NEWS_CATEGORIES,
  type NewsCategory,
} from "@dexera/api-client";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/arc/button/button";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Select } from "@/components/arc/select/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import {
  DENSITIES,
  type IntelligenceTab,
  type IntelligenceView,
  NEWS_MARKETS,
  saveIntelligenceView,
} from "@/lib/intelligence-view";
import { relativeTime } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { fetchOverview, fetchSources } from "./api";
import { Feed } from "./feed";
import styles from "./intelligence.module.css";
import { CATEGORY_LABELS, symbolOf, WINDOW_LABELS } from "./labels";
import { MarketPulse, PulseSample, TopicPulse } from "./pulse";
import { Sources } from "./sources";
import { useNews } from "./use-news";

const ALL = "all";

const TABS: Record<IntelligenceTab, string> = {
  feed: "Feed",
  markets: "Markets",
  topics: "Topics",
  sources: "Sources",
};

const WINDOW_OPTIONS = API_ENUMS.NewsWindow.map((value) => ({
  value,
  label: WINDOW_LABELS[value],
}));
const CATEGORY_OPTIONS = [
  { value: ALL, label: "Every topic" },
  ...NEWS_CATEGORIES.map((value) => ({ value, label: CATEGORY_LABELS[value] })),
];
const MARKET_OPTIONS = [
  { value: ALL, label: "Every market" },
  ...NEWS_MARKETS.map((value) => ({ value, label: symbolOf(value) })),
];
const DENSITY_OPTIONS = DENSITIES.map((value) => ({
  value,
  label: value === "compact" ? "Compact" : "Comfortable",
}));

/** Refreshes what is shown this often; sources publish within minutes. */
const REFRESH_MS = 5 * 60_000;

/** Intelligence: news Dexera has read, by story, market, topic and source. */
export function IntelligencePage({ initialView }: { initialView: IntelligenceView }) {
  const [view, setView] = useState(initialView);
  const change = useCallback((patch: Partial<IntelligenceView>) => {
    setView((current) => {
      const next = { ...current, ...patch };
      saveIntelligenceView(next);
      return next;
    });
  }, []);

  const news = useNews(view);
  const overview = useFetched(
    (signal) => fetchOverview({ window: view.window }, signal),
    "We couldn't load the overview. Try again.",
  );
  const sources = useFetched(fetchSources, "We couldn't load the sources. Try again.");
  // A new window asks again.
  useEffect(() => overview.reload(), [view.window]);
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => {
      setNow(Date.now());
      overview.reload();
      sources.reload();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [overview.reload, sources.reload]);

  const filtered = view.category !== null || view.market !== null || view.source !== null;
  const clearFilters = () => change({ category: null, market: null, source: null });
  const source = sources.state.kind === "ready" ? sources.state.data.sources[0] : undefined;

  return (
    <main className={styles.frame}>
      <div className={styles.page}>
        <header className={styles.header}>
          <div className={styles.heading}>
            <h1 className={styles.title}>Intelligence</h1>
            <p className={styles.lede}>
              News Dexera has read and sorted by market and topic. Context, never a trading signal.
            </p>
          </div>
          {source && now ? (
            <p className={styles.freshness} data-status={source.status}>
              <span className={styles.pulseDot} aria-hidden="true" />
              {source.name}
              {source.checked_at_ms ? `, read ${relativeTime(source.checked_at_ms, now)}` : ""}
            </p>
          ) : null}
        </header>

        <Tabs
          value={view.tab}
          onValueChange={(tab) => {
            if (isOneOf(Object.keys(TABS) as IntelligenceTab[], tab)) change({ tab });
          }}
          className={styles.tabs}
        >
          <div className={styles.toolbar}>
            <TabsList aria-label="Intelligence views">
              {(Object.keys(TABS) as IntelligenceTab[]).map((tab) => (
                <TabsTrigger key={tab} value={tab}>
                  {TABS[tab]}
                </TabsTrigger>
              ))}
            </TabsList>
            <SegmentedControl
              label="Time window"
              options={WINDOW_OPTIONS}
              value={view.window}
              onValueChange={(window) => {
                if (isOneOf(API_ENUMS.NewsWindow, window)) change({ window });
              }}
            />
          </div>

          <TabsContent value="feed" className={styles.panel}>
            <div className={styles.filters}>
              <Select
                label="Topic"
                options={CATEGORY_OPTIONS}
                value={view.category ?? ALL}
                onValueChange={(category) =>
                  change({ category: isOneOf(NEWS_CATEGORIES, category) ? category : null })
                }
              />
              <Select
                label="Market"
                options={MARKET_OPTIONS}
                value={view.market ?? ALL}
                onValueChange={(market) =>
                  change({ market: isOneOf(NEWS_MARKETS, market) ? market : null })
                }
              />
              {sources.state.kind === "ready" && sources.state.data.sources.length > 1 ? (
                <Select
                  label="Source"
                  options={[
                    { value: ALL, label: "Every source" },
                    ...sources.state.data.sources.map((item) => ({
                      value: item.id,
                      label: item.name,
                    })),
                  ]}
                  value={view.source ?? ALL}
                  onValueChange={(next) =>
                    change({ source: isOneOf(API_ENUMS.NewsSourceId, next) ? next : null })
                  }
                />
              ) : null}
              <div className={styles.filterEnd}>
                {filtered ? (
                  <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : null}
                <SegmentedControl
                  label="Density"
                  options={DENSITY_OPTIONS}
                  value={view.density}
                  onValueChange={(density) => {
                    if (isOneOf(DENSITIES, density)) change({ density });
                  }}
                />
              </div>
            </div>
            <Feed
              state={news.state}
              density={view.density}
              filtered={filtered}
              onLoadMore={news.loadMore}
              onRetry={news.reload}
              onClearFilters={clearFilters}
            />
          </TabsContent>

          <TabsContent value="markets" className={styles.panel}>
            <p className={styles.panelLede}>
              Stories that may move each market, shaded by how many and colored by which way their
              words lean. Choose a market to read them.
            </p>
            <FetchedView
              state={overview.state}
              label="Loading markets"
              sample={<PulseSample rows={8} />}
              onRetry={overview.reload}
            >
              {(data) => (
                <MarketPulse
                  overview={data}
                  onPick={(market: InstrumentId) =>
                    change({ tab: "feed", market, category: null, source: null })
                  }
                />
              )}
            </FetchedView>
          </TabsContent>

          <TabsContent value="topics" className={styles.panel}>
            <p className={styles.panelLede}>
              What the news is about, hour by hour. Choose a topic to read its stories.
            </p>
            <FetchedView
              state={overview.state}
              label="Loading topics"
              sample={<PulseSample rows={9} />}
              onRetry={overview.reload}
            >
              {(data) => (
                <TopicPulse
                  overview={data}
                  onPick={(category: NewsCategory) =>
                    change({ tab: "feed", category, market: null, source: null })
                  }
                />
              )}
            </FetchedView>
          </TabsContent>

          <TabsContent value="sources" className={styles.panel}>
            <FetchedView
              state={sources.state}
              label="Loading sources"
              sample={<PulseSample rows={4} />}
              onRetry={sources.reload}
            >
              {(data) => <Sources sources={data} now={now} />}
            </FetchedView>
          </TabsContent>
        </Tabs>
      </div>
    </main>
  );
}
