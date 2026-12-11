"use client";

import {
  API_LIMITS,
  type ArticleId,
  type InstrumentId,
  isOneOf,
  type NewsOverview,
  type OutlookOverview,
  type PositioningSummary,
} from "@dexera/api-client";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useToday } from "@/components/arc/calendar/calendar";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Switch } from "@/components/arc/switch/switch";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { LoadingSample, type LoadingSampleProps } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import {
  type IntelligenceView,
  marketOrDefault,
  NEWS_MARKETS,
  NEWS_VIEWS,
  type NewsView,
  saveIntelligenceView,
} from "@/lib/intelligence-view";
import { sameDay } from "@/lib/time";
import { type Fetched, useFetched } from "@/lib/use-fetched";
import { fetchOutlook, fetchOverview } from "./api";
import { CALENDAR_WAIT, CalendarPanel } from "./calendar";
import { outlookByMarket } from "./context-model";
import { dayHeading, firstDay, lastDay, spanOf, TODAY } from "./day";
import { DayPicker } from "./day-picker";
import { Feed } from "./feed";
import { MarketFocus, TopicFilter } from "./filters";
import { FUNDING_WAIT, FundingPanel } from "./funding";
import styles from "./intelligence.module.css";
import { symbolOf } from "./labels";
import layout from "./layout.module.css";
import type { ModuleId } from "./layout-model";
import { MarketDetail, type MarketLinks } from "./market-detail";
import { ModuleBody } from "./modules";
import { Overview } from "./overview";
import { POSITIONING_WAIT, PositioningPanel } from "./positioning";
import { MarketPulses, MarketSample } from "./pulse";
import { SEASONALITY_WAIT, SeasonalityPanel } from "./seasonality";
import { SectionNav } from "./section-nav";
import { type Place, placeHref, placeOf, SECTION_LABELS, type Section } from "./sections";
import { TopicMap, TopicMapSample } from "./topics";
import { useLayout } from "./use-layout";
import { type NewsState, useNews } from "./use-news";

/** How often today's stories and counts are read again. */
const REFRESH_MS = 5 * 60_000;

const NEWS_VIEW_LABELS = { stories: "Stories", topics: "Topics" } satisfies Record<
  NewsView,
  string
>;

/** Moves to a place: a section is a step back can return from, a market replaces the address. */
export type Go = (place: Partial<Place>) => void;

/** Intelligence: the day's market news, the outlook, where speculators stand, funding, how
 *  markets behave by season and what is scheduled. An overview of cards, each leading to its full
 *  view, all following one market and one day. */
export function IntelligencePage({ initialView }: { initialView: IntelligenceView }) {
  const [view, setView] = useState(initialView);
  const change = useCallback((patch: Partial<IntelligenceView>) => {
    setView((current) => {
      const next = { ...current, ...patch };
      saveIntelligenceView(next);
      return next;
    });
  }, []);
  const params = useSearchParams();
  const place = useMemo(() => placeOf(params), [params]);
  const go = useCallback<Go>((next) => {
    const current = placeOf(new URLSearchParams(window.location.search));
    const href = placeHref({ ...current, ...next });
    if (href === `${window.location.pathname}${window.location.search}`) return;
    // A new section is a step Back returns from; the market followed changes in place.
    const step = next.section !== undefined && next.section !== current.section;
    window.history[step ? "pushState" : "replaceState"](null, "", href);
  }, []);

  // A new section starts at the top of the page.
  const top = useRef<HTMLDivElement>(null);
  const opened = useRef(place.section);
  useEffect(() => {
    if (opened.current === place.section) return;
    opened.current = place.section;
    const node = top.current;
    if (node && node.getBoundingClientRect().top < 0) node.scrollIntoView({ block: "start" });
  }, [place.section]);

  // The server does not know the reader's time zone, so the day is chosen once the page runs.
  // One day serves every module. Only the calendar looks ahead: elsewhere a later day reads today.
  const today = useToday();
  const [picked, setPicked] = useState<Date | null>(null);
  const ahead = place.section === "calendar";
  const chosen = picked ?? today;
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
      if (place.section === "calendar" && view.calendarView === "table" && today) {
        const diff = Math.round((next.getTime() - today.getTime()) / 86_400_000);
        const range =
          diff === -1 ? "yesterday" : diff === 0 ? "today" : diff === 1 ? "tomorrow" : "day";
        change({ calendarRange: range });
      }
    },
    [today, place.section, view.calendarView, change],
  );

  return (
    <main className={styles.frame}>
      <div className={styles.page} ref={top}>
        <header className={styles.header}>
          <div className={styles.heading}>
            <h1 className={styles.title}>Intelligence</h1>
            <p className={styles.lede}>
              The news, positioning, funding and seasons behind the markets you trade.
            </p>
          </div>
          <div className={styles.headerTools}>
            <MarketFocus value={place.market} onChange={(market) => go({ market })} />
            {today && chosen && shown && first && last ? (
              <DayPicker
                day={ahead ? chosen : shown}
                today={today}
                first={first}
                last={ahead ? last : today}
                onChange={pickFromHeader}
              />
            ) : null}
          </div>
        </header>
        <div className={layout.body}>
          <SectionNav place={place} onSection={(section) => go({ section })} />
          <div className={layout.content}>
            {today && chosen && shown && first && last ? (
              // A new day starts the news over; the calendar may look past today.
              <DayView
                key={shown.getTime()}
                day={shown}
                calendarDay={chosen}
                today={today}
                first={first}
                last={last}
                view={view}
                change={change}
                place={place}
                go={go}
                onDay={pick}
              />
            ) : (
              // The sections and their tools are there at once; only what they show waits.
              <Sections view={view} change={change} place={place} go={go} data={WAITING} />
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

/** Everything for one day. */
function DayView({
  day,
  calendarDay,
  today,
  first,
  last,
  view,
  change,
  place,
  go,
  onDay,
}: {
  /** The day the news and context show, today at the latest. */
  day: Date;
  /** The day the calendar shows, which may be ahead. */
  calendarDay: Date;
  today: Date;
  /** The earliest and latest days that can be picked. */
  first: Date;
  last: Date;
  view: IntelligenceView;
  change: (patch: Partial<IntelligenceView>) => void;
  place: Place;
  go: Go;
  onDay: (day: Date) => void;
}) {
  const isToday = sameDay(day, today);
  const span = useMemo(() => spanOf(day), [day]);
  const [now, setNow] = useState(() => Date.now());

  const news = useNews({
    span,
    categories: view.categories,
    markets: place.market ? [place.market] : [],
  });
  const overview = useFetched(
    (signal) => fetchOverview({ start_ms: span.start, end_ms: span.end }, signal),
    "We couldn't load the day's markets. Try again.",
  );
  // The outlook is about now, so only today carries it.
  const outlook = useFetched(
    (signal) => (isToday ? fetchOutlook(signal) : Promise.resolve(null)),
    "The outlook is unavailable right now.",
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
    <Sections
      view={view}
      change={change}
      place={place}
      go={go}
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
        onRetryOutlook: outlook.reload,
      }}
    />
  );
}

/** The days the context shows, once the page runs and knows the reader's day. */
type Days = {
  day: Date;
  calendarDay: Date;
  today: Date;
  first: Date;
  last: Date;
  /** The end of the day shown, or undefined for today. */
  asOf: number | undefined;
  onDay: (day: Date) => void;
};

/** A view that needs the reader's day, its skeleton until the page knows it. */
function WithDays({
  days,
  wait,
  children,
}: {
  days: Days | null;
  wait: LoadingSampleProps;
  children: (days: Days) => ReactNode;
}) {
  return days ? children(days) : <LoadingSample {...wait} />;
}

/** What the sections show, loaded or still on its way. */
type SectionData = {
  news: NewsState;
  overview: Fetched<NewsOverview>;
  /** Today's outlook; null on another day. */
  outlook: Fetched<OutlookOverview | null>;
  now: number;
  isToday: boolean;
  /** The day shown, as the feed's heading says it. */
  heading: string;
  /** The days the context shows, unknown until the page runs. */
  days: Days | null;
  onLoadMore: () => void;
  onRetryNews: () => void;
  onRetryOverview: () => void;
  onRetryOutlook: () => void;
};

const nothing = () => {};

/** Before the reader's day is known, which is today: everything loading. */
const WAITING: SectionData = {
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
  onRetryOutlook: nothing,
};

/** The overview, or one module's full view. */
function Sections({
  view,
  change,
  place,
  go,
  data,
}: {
  view: IntelligenceView;
  change: (patch: Partial<IntelligenceView>) => void;
  place: Place;
  go: Go;
  data: SectionData;
}) {
  const { news, overview, now, isToday, heading, days } = data;
  const { layout: saved, dispatch } = useLayout();
  // The story a card opened the news on.
  const [story, setStory] = useState<ArticleId | null>(null);
  const counts = overview.kind === "ready" ? overview.data : null;
  const outlook = data.outlook.kind === "ready" ? data.outlook.data : null;
  const { market } = place;

  /** Positioning opens on the futures picked: a tracked market's are followed by every module,
   *  others leave the market followed for these futures alone. */
  const pickFutures = (summary: PositioningSummary) => {
    change({ futures: summary.market });
    const instrument = isOneOf(NEWS_MARKETS, summary.instrument) ? summary.instrument : null;
    go({ market: instrument });
  };
  const open = (section: ModuleId, next?: InstrumentId | null) =>
    go(next === undefined ? { section } : { section, market: next });

  const openDay = (at: Date) => {
    change({ calendarRange: "day" });
    days?.onDay(at);
    open("calendar");
  };

  const links: MarketLinks = {
    stories: (instrument) => {
      change({ categories: [] });
      open("news", instrument);
    },
    positioning: (futures) => {
      change({ futures });
      open("positioning");
    },
    seasonality: (instrument) => open("seasonality", instrument),
    funding: (instrument) => open("funding", instrument),
    calendar: openDay,
  };

  const section: Section = place.section;
  if (section === "overview")
    return (
      <Overview
        layout={saved}
        dispatch={dispatch}
        place={place}
        onOpen={(id) => open(id)}
        renderModule={(id, size) => (
          <ModuleBody
            id={id}
            size={size}
            market={market}
            news={news}
            outlook={data.outlook}
            isToday={isToday}
            days={days}
            onRetryNews={data.onRetryNews}
            onRetryOutlook={data.onRetryOutlook}
            open={open}
            onStory={(id) => {
              setStory(id);
              open("news");
            }}
            onFutures={pickFutures}
            onEvent={openDay}
          />
        )}
      />
    );

  return (
    <section key={section} className={layout.section} aria-label={SECTION_LABELS[section]}>
      {section === "news" ? (
        <>
          <div className={styles.panelBar}>
            <SegmentedControl
              label="News view"
              options={NEWS_VIEWS.map((value) => ({ value, label: NEWS_VIEW_LABELS[value] }))}
              value={view.news}
              onValueChange={(value) => {
                if (isOneOf(NEWS_VIEWS, value)) change({ news: value });
              }}
            />
          </div>
          {view.news === "stories" ? (
            <Feed
              state={news}
              heading={heading}
              isToday={isToday}
              rows={view.rows}
              onRowsChange={(rows) => change({ rows })}
              story={story}
              filtered={view.categories.length > 0 || market !== null}
              filters={
                <TopicFilter
                  overview={counts}
                  value={view.categories}
                  onChange={(categories) => change({ categories })}
                />
              }
              onLoadMore={data.onLoadMore}
              onRetry={data.onRetryNews}
              onClearFilters={() => {
                change({ categories: [] });
                go({ market: null });
              }}
            />
          ) : (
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
                  onPick={(category) => change({ news: "stories", categories: [category] })}
                />
              )}
            </FetchedView>
          )}
        </>
      ) : null}

      {section === "outlook" ? (
        <>
          {market ? null : (
            <div className={styles.panelBar}>
              <Switch
                label="Hide quiet markets"
                checked={view.hideQuiet}
                onCheckedChange={(hideQuiet) => change({ hideQuiet })}
              />
            </div>
          )}
          {isToday && data.outlook.kind === "error" ? (
            <p className={styles.panelNote}>{data.outlook.message}</p>
          ) : null}
          <FetchedView
            state={overview}
            label="Loading markets"
            sample={<MarketSample />}
            onRetry={data.onRetryOverview}
          >
            {(day) => {
              const outlooks = outlookByMarket(outlook);
              const maxConfidence = outlook?.max_confidence ?? API_LIMITS.outlook_max_confidence;
              const busiest = Math.max(
                1,
                ...day.markets.flatMap((pulse) => pulse.buckets.map((cell) => cell.articles)),
              );
              const focused = market && day.markets.find((pulse) => pulse.instrument === market);
              return focused ? (
                <div className={styles.focusedMarket}>
                  <h2 className={styles.focusedTitle}>
                    <MarketLogo market={focused.instrument} size={28} />
                    {symbolOf(focused.instrument)}
                  </h2>
                  <MarketDetail
                    market={focused}
                    overview={day}
                    busiest={busiest}
                    now={now}
                    outlook={outlooks.get(focused.instrument)}
                    maxConfidence={maxConfidence}
                    links={links}
                  />
                </div>
              ) : (
                <MarketPulses
                  overview={day}
                  now={now}
                  isToday={isToday}
                  outlooks={outlooks}
                  maxConfidence={maxConfidence}
                  shown={[]}
                  hideQuiet={view.hideQuiet}
                  onShowAll={() => change({ hideQuiet: false })}
                  links={links}
                />
              );
            }}
          </FetchedView>
        </>
      ) : null}

      {section === "positioning" ? (
        <WithDays days={days} wait={POSITIONING_WAIT}>
          {({ asOf }) => (
            <PositioningPanel
              asOf={asOf}
              focus={market}
              picked={view.futures}
              onPick={pickFutures}
            />
          )}
        </WithDays>
      ) : null}

      {section === "funding" ? (
        <WithDays days={days} wait={FUNDING_WAIT}>
          {() => (
            <FundingPanel
              market={marketOrDefault(market)}
              onMarket={(next) => go({ market: next })}
            />
          )}
        </WithDays>
      ) : null}

      {section === "seasonality" ? (
        <WithDays days={days} wait={SEASONALITY_WAIT}>
          {({ day }) => (
            <SeasonalityPanel day={day} isToday={isToday} market={marketOrDefault(market)} />
          )}
        </WithDays>
      ) : null}

      {section === "calendar" ? (
        <WithDays days={days} wait={CALENDAR_WAIT}>
          {(known) => (
            <CalendarPanel
              day={known.calendarDay}
              today={known.today}
              first={known.first}
              last={known.last}
              market={market}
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
                  ...(patch.importance !== undefined
                    ? { calendarImportance: patch.importance }
                    : {}),
                  ...(patch.sectors !== undefined ? { calendarSectors: patch.sectors } : {}),
                  ...(patch.includeCrypto !== undefined
                    ? { calendarCrypto: patch.includeCrypto }
                    : {}),
                })
              }
              onDay={known.onDay}
              onMarket={(instrument) => {
                change({ categories: [] });
                open("news", instrument);
              }}
              onPositioning={() => open("positioning")}
            />
          )}
        </WithDays>
      ) : null}
    </section>
  );
}
