"use client";

import type {
  ArticleId,
  InstrumentId,
  MarketFunding,
  OutlookOverview,
  PositioningSummary,
} from "@dexera/api-client";
import { type ComponentType, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { Icon } from "@/components/icon/icon";
import { Loading, SampleCircle } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { marketOrDefault } from "@/lib/intelligence-view";
import { formatSignedPercent } from "@/lib/market-format";
import { addDays, formatTime, startOfDay, timeLeft } from "@/lib/time";
import type { Fetched } from "@/lib/use-fetched";
import { useFetched } from "@/lib/use-fetched";
import { useNow } from "@/lib/use-now";
import { fetchCalendar, fetchFunding, fetchPositioning, fetchSeasonality } from "./api";
import { moving } from "./calendar-model";
import { NetLine, Track, TrackSample } from "./context-charts";
import { CROWDING_LABELS, CROWDING_SIDE, eventShortLabel, FUTURES_LABELS } from "./context-labels";
import {
  byCrowding,
  crowdedSide,
  historyText,
  percentileText,
  positioningOf,
  weekStreakText,
  yearsUp,
} from "./context-model";
import { MONTH_LONG_NAMES, shortDate, WEEKDAY_NAMES } from "./day";
import { DIRECTION_ICONS, Lean } from "./direction";
import { noStories } from "./empty";
import {
  aprText,
  LONGS_PAY,
  MONTH_DAYS,
  payingMost,
  SHORTS_PAY,
  WEEK_DAYS,
  windowOf,
} from "./funding-model";
import { columnCount } from "./grid";
import { sideOf, symbolOf } from "./labels";
import { isTall, isWide, type ModuleId, type ModuleSize, SIZE_SPAN } from "./layout-model";
import { Conviction } from "./lean";
import { LEAN_LABELS, reasonLabel, signedWeight } from "./lean-model";
import styles from "./modules.module.css";
import { MonthBars, seasonOf } from "./seasonality";
import { Stat, Stats, StatsSample } from "./stat";
import type { NewsState } from "./use-news";

/** What every card is given: its size, the market followed and how to lead on. */
export type ModuleContext = {
  size: ModuleSize;
  market: InstrumentId | null;
  news: NewsState;
  outlook: Fetched<OutlookOverview | null>;
  isToday: boolean;
  /** The day shown and today, unknown until the page runs. */
  days: { day: Date; today: Date; asOf: number | undefined } | null;
  onRetryNews: () => void;
  onRetryOutlook: () => void;
  /** Opens a module's full view, following `market` when given (null follows every one). */
  open: (section: ModuleId, market?: InstrumentId | null) => void;
  /** Opens the news on this story. */
  onStory: (story: ArticleId) => void;
  /** Opens Positioning on these futures. */
  onFutures: (summary: PositioningSummary) => void;
  /** Opens the calendar on this day. */
  onEvent: (day: Date) => void;
};

/** How many rows a card of this size has room for, for a skeleton or a list split in groups. */
const rowsFor = (size: ModuleSize, each = 4) => (isTall(size) ? each * 2 + 1 : each);

/** The most rows a list offers before it is measured. */
const MOST_ROWS = 24;

/** A list that shows as many whole rows as its card has room for, measured as the card resizes:
 *  attach `ref` to the list and show `fit` items. */
function useFit() {
  const ref = useRef<HTMLUListElement>(null);
  const [fit, setFit] = useState(MOST_ROWS);
  useLayoutEffect(() => {
    const list = ref.current;
    const body = list?.closest<HTMLElement>("[data-fit]");
    if (!list || !body) return;
    const measure = () => {
      const row = list.firstElementChild as HTMLElement | null;
      if (!row) return;
      const style = getComputedStyle(list);
      const gap = Number.parseFloat(style.rowGap) || 0;
      const columns = columnCount(style);
      const room = body.getBoundingClientRect().bottom - list.getBoundingClientRect().top;
      const rows = Math.max(1, Math.floor((room + gap) / (row.offsetHeight + gap)));
      setFit(rows * columns);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  });
  return { ref, fit };
}

/** The card's body for a module. */
export function ModuleBody({ id, ...context }: { id: ModuleId } & ModuleContext) {
  const Body = MODULE_BODIES[id];
  return <Body {...context} />;
}

/** A note in place of a list: nothing to show, or why. */
function Quiet({ children }: { children: ReactNode }) {
  return <p className={styles.quiet}>{children}</p>;
}

/** A card's load failure, Arc's alert kept to the card's measure. */
const problem = (alert: ReactNode) => <div className={styles.failed}>{alert}</div>;

/** Why a card could not load, with a retry, kept small. */
function Failed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className={styles.failed}>
      <Alert tone="danger" title={message}>
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </Alert>
    </div>
  );
}

/** Filler rows for a list card's skeleton: each row's own parts, so bars sit where its words will. */
function RowsSample({
  count,
  columns,
  row,
  track,
}: {
  count: number;
  columns?: 1 | 2;
  row: ReactNode;
  /** Rows with a track under them, as Positioning's. */
  track?: boolean;
}) {
  return (
    <ul className={styles.list} data-columns={columns}>
      {Array.from({ length: count * (columns ?? 1) }, (_, index) => (
        <li key={index} className={styles.row} data-track={track || undefined}>
          {row}
        </li>
      ))}
    </ul>
  );
}

/** A market's logo and symbol in a sample. */
const MARKET_SAMPLE = (
  <span className={styles.market}>
    <SampleCircle size={20} />
    Symbol
  </span>
);

const NEWS_ROW = (
  <>
    <span className={styles.rowLead}>Time</span>
    <span className={styles.rowMain}>A headline of about this length here</span>
  </>
);

const FACTOR_ROW = (
  <>
    <span className={styles.rowMain}>A reason of about this length</span>
    <span className={styles.rowFigure}>Weight</span>
  </>
);

const OUTLOOK_ROW = (
  <>
    {MARKET_SAMPLE}
    <span className={styles.rowFigure}>A lean</span>
  </>
);

const POSITIONING_ROW = (
  <>
    <span className={styles.rowMain}>Futures market</span>
    <span className={styles.rowFigure}>Crowding</span>
    <span className={styles.rowTrack}>
      <TrackSample look="percentile" />
    </span>
  </>
);

const FUNDING_ROW = (
  <>
    {MARKET_SAMPLE}
    <span className={styles.rowFigure}>Rate</span>
  </>
);

const CALENDAR_ROW = (
  <>
    <span className={styles.kindDot} />
    <span className={styles.rowMain}>A scheduled event</span>
    <span className={styles.rowFigure}>
      <span className={styles.left}>Soon</span>
      <span className={styles.when}>Some day</span>
    </span>
  </>
);

/** One market's figures, as Funding and Seasonality show the market followed. A tall card's
 *  chart comes in below them, where nothing else moves. */
const FIGURES_SAMPLE = (
  <div className={styles.stack}>
    {MARKET_SAMPLE}
    <StatsSample look="pairs" count={2} />
  </div>
);

/** A list that shows as many whole rows as its card has room for. Each item renders its `li`. */
function FitList<Item>({
  items,
  label,
  columns,
  render,
}: {
  items: readonly Item[];
  label: string;
  /** Two columns when the card is wide enough. */
  columns?: 1 | 2;
  render: (item: Item) => ReactNode;
}) {
  const { ref, fit } = useFit();
  return (
    <ul ref={ref} className={styles.list} data-columns={columns} aria-label={label}>
      {items.slice(0, fit).map(render)}
    </ul>
  );
}

/** A market's logo and symbol, the start of most rows. */
function MarketName({ market }: { market: InstrumentId }) {
  return (
    <span className={styles.market}>
      <MarketLogo market={market} size={20} />
      {symbolOf(market)}
    </span>
  );
}

/** The day's newest stories, each opening the news on it. A wide card shows the markets they may
 *  move. */
function NewsModule({ size, news, isToday, onStory, onRetryNews }: ModuleContext) {
  const wide = isWide(size);
  return (
    <Loading
      loading={news.kind === "loading"}
      label="Loading news"
      sample={<RowsSample count={rowsFor(size)} row={NEWS_ROW} />}
    >
      {() => {
        if (news.kind === "error") return <Failed message={news.message} onRetry={onRetryNews} />;
        if (news.kind !== "ready") return null;
        if (news.articles.length === 0) return <Quiet>{noStories(isToday).title}</Quiet>;
        return (
          <FitList
            label="Newest stories"
            items={news.articles}
            render={(article) => (
              <li key={article.id}>
                <button type="button" className={styles.row} onClick={() => onStory(article.id)}>
                  <span className={styles.rowLead}>{formatTime(article.published_at_ms)}</span>
                  <span className={styles.rowMain}>{article.headline}</span>
                  {wide ? (
                    <span className={styles.rowEnd}>
                      {article.impacts.slice(0, 2).map((impact) => (
                        <Lean
                          key={impact.instrument}
                          symbol={symbolOf(impact.instrument)}
                          direction={impact.direction}
                        />
                      ))}
                    </span>
                  ) : null}
                </button>
              </li>
            )}
          />
        );
      }}
    </Loading>
  );
}

/** Today's lean: the market followed with its factors, or the markets leaning hardest. */
function OutlookModule({ size, market, outlook, isToday, open, onRetryOutlook }: ModuleContext) {
  return (
    <FetchedView
      state={outlook}
      label="Loading the outlook"
      sample={
        market ? (
          <div className={styles.stack}>
            <div className={styles.verdict}>
              {MARKET_SAMPLE}
              <span className={styles.verdictWord}>A lean</span>
            </div>
            <RowsSample count={rowsFor(size)} row={FACTOR_ROW} />
          </div>
        ) : (
          <RowsSample count={rowsFor(size)} columns={SIZE_SPAN[size].columns} row={OUTLOOK_ROW} />
        )
      }
      problem={problem}
      onRetry={onRetryOutlook}
    >
      {(data) => {
        if (!isToday || !data) return <Quiet>The outlook is for today only.</Quiet>;
        if (market) {
          const one = data.markets.find((each) => each.instrument === market);
          if (!one) return <Quiet>No outlook for {symbolOf(market)} yet.</Quiet>;
          return (
            <div className={styles.stack}>
              <div className={styles.verdict} data-direction={one.lean}>
                <MarketName market={market} />
                <span className={styles.verdictWord}>
                  <Icon icon={DIRECTION_ICONS[one.lean]} size={16} />
                  {LEAN_LABELS[one.lean]}
                </span>
                <Conviction confidence={one.confidence} max={data.max_confidence} />
              </div>
              <FitList
                label="Factors"
                items={one.factors}
                render={(factor) => (
                  <li key={`${factor.kind}-${factor.reason}`} className={styles.row} data-static="">
                    <span className={styles.rowMain}>{reasonLabel(factor)}</span>
                    <span className={styles.rowFigure} data-direction={sideOf(factor.weight)}>
                      {signedWeight(factor.weight)}
                    </span>
                  </li>
                )}
              />
            </div>
          );
        }
        const ranked = [...data.markets].sort((a, b) => Math.abs(b.score) - Math.abs(a.score));
        if (ranked.length === 0) return <Quiet>No outlook yet.</Quiet>;
        return (
          <FitList
            label="Leaning most"
            columns={SIZE_SPAN[size].columns}
            items={ranked}
            render={(each) => (
              <li key={each.instrument}>
                <button
                  type="button"
                  className={styles.row}
                  onClick={() => open("outlook", each.instrument)}
                >
                  <MarketName market={each.instrument} />
                  <span className={styles.rowFigure} data-direction={each.lean}>
                    {LEAN_LABELS[each.lean]}
                  </span>
                </button>
              </li>
            )}
          />
        );
      }}
    </FetchedView>
  );
}

/** Where speculators stand: the market followed's futures, or the most crowded ones. */
function PositioningModule({ size, market, days, open, onFutures }: ModuleContext) {
  const asOf = days?.asOf;
  const overview = useFetched(
    (signal) => fetchPositioning({ as_of_ms: asOf }, signal),
    "We couldn't load positioning.",
    String(asOf),
  );
  return (
    <FetchedView
      state={days ? overview.state : { kind: "loading" }}
      label="Loading positioning"
      sample={
        market ? (
          <div className={styles.stack}>
            <div className={styles.figureHead}>
              <span className={styles.figureName}>Futures market</span>
              <span className={styles.rowFigure}>Crowding</span>
            </div>
            <TrackSample look="percentile" />
            <p className={styles.caption}>Where speculators stand against their history</p>
          </div>
        ) : (
          <RowsSample
            count={rowsFor(size, 3)}
            columns={SIZE_SPAN[size].columns}
            row={POSITIONING_ROW}
            track
          />
        )
      }
      problem={problem}
      onRetry={overview.reload}
    >
      {(data) => {
        if (data.markets.length === 0) return <Quiet>No positioning yet.</Quiet>;
        const focused = positioningOf(data, market);
        if (focused) {
          const name = FUTURES_LABELS[focused.market];
          const label = percentileText(focused.percentile, historyText(focused.weeks));
          return (
            <div className={styles.stack}>
              <div className={styles.figureHead}>
                <span className={styles.figureName}>{name}</span>
                <span className={styles.rowFigure} data-direction={CROWDING_SIDE[focused.crowding]}>
                  {CROWDING_LABELS[focused.crowding]}
                </span>
              </div>
              <Track
                look="percentile"
                at={focused.percentile}
                side={crowdedSide(focused.percentile)}
                label={label}
              />
              <p className={styles.caption}>
                {label}. {weekStreakText(focused.streak)}.
              </p>
              {isTall(size) ? (
                <NetLine values={focused.recent} label="Speculators' net over the last year" />
              ) : null}
            </div>
          );
        }
        return (
          <div className={styles.stack}>
            {market ? <Quiet>No futures positioning for {symbolOf(market)}.</Quiet> : null}
            <FitList
              label="Most crowded"
              columns={SIZE_SPAN[size].columns}
              items={byCrowding(data)}
              render={(summary) => (
                <li key={summary.market}>
                  <button
                    type="button"
                    className={styles.row}
                    data-track=""
                    onClick={() => {
                      onFutures(summary);
                      open("positioning");
                    }}
                  >
                    <span className={styles.rowMain}>{FUTURES_LABELS[summary.market]}</span>
                    <span
                      className={styles.rowFigure}
                      data-direction={CROWDING_SIDE[summary.crowding]}
                    >
                      {CROWDING_LABELS[summary.crowding]}
                    </span>
                    <span className={styles.rowTrack}>
                      <Track
                        look="percentile"
                        at={summary.percentile}
                        side={crowdedSide(summary.percentile)}
                      />
                    </span>
                  </button>
                </li>
              )}
            />
          </div>
        );
      }}
    </FetchedView>
  );
}

/** What holding a perpetual costs: the market followed's rates, or where either side pays most. */
function FundingModule({ size, market, open }: ModuleContext) {
  const overview = useFetched(
    (signal) => fetchFunding(signal),
    "We couldn't load funding.",
    "funding",
  );
  // Side by side on a wide card, one above the other on a narrow one, where a small card has room
  // for one market each.
  const each = { small: 1, wide: 3, tall: 5, large: 8 }[size];
  return (
    <FetchedView
      state={overview.state}
      label="Loading funding"
      sample={
        market ? (
          FIGURES_SAMPLE
        ) : (
          <div className={styles.ends}>
            {[LONGS_PAY, SHORTS_PAY].map((title) => (
              <section key={title}>
                <span className={styles.groupTitle}>{title}</span>
                <RowsSample count={each} row={FUNDING_ROW} />
              </section>
            ))}
          </div>
        )
      }
      problem={problem}
      onRetry={overview.reload}
    >
      {(data) => {
        if (data.markets.length === 0) return <Quiet>No funding yet.</Quiet>;
        if (market) {
          const one = data.markets.find((funding) => funding.summary.instrument === market);
          if (!one) return <Quiet>No funding for {symbolOf(market)} yet.</Quiet>;
          const { summary } = one;
          const week = windowOf(summary, WEEK_DAYS);
          const month = windowOf(summary, MONTH_DAYS);
          return (
            <div className={styles.stack}>
              <MarketName market={market} />
              <Stats look="pairs">
                <Stat
                  label="Latest"
                  value={formatSignedPercent(summary.latest_apr_pct)}
                  note={CROWDING_LABELS[summary.crowding]}
                  side={sideOf(summary.latest_apr_pct)}
                />
                <Stat
                  label={`${WEEK_DAYS} days`}
                  value={week ? formatSignedPercent(week.mean_apr_pct) : "None yet"}
                  note={month ? `${aprText(month.mean_apr_pct)} over ${MONTH_DAYS} days` : ""}
                  side={sideOf(week?.mean_apr_pct)}
                />
              </Stats>
              {isTall(size) ? (
                <NetLine
                  values={summary.daily_apr_pct}
                  label={`${symbolOf(market)} daily funding, a year's rate`}
                />
              ) : null}
            </div>
          );
        }
        const { longs, shorts } = payingMost(data.markets, each);
        const row = (funding: MarketFunding) => (
          <li key={funding.summary.instrument}>
            <button
              type="button"
              className={styles.row}
              onClick={() => open("funding", funding.summary.instrument)}
            >
              <MarketName market={funding.summary.instrument} />
              <span
                className={styles.rowFigure}
                data-direction={sideOf(funding.summary.latest_apr_pct)}
              >
                {formatSignedPercent(funding.summary.latest_apr_pct)}
              </span>
            </button>
          </li>
        );
        return (
          <div className={styles.ends}>
            <section aria-label={LONGS_PAY}>
              <h3 className={styles.groupTitle}>{LONGS_PAY}</h3>
              <ul className={styles.list}>{longs.map(row)}</ul>
            </section>
            <section aria-label={SHORTS_PAY}>
              <h3 className={styles.groupTitle}>{SHORTS_PAY}</h3>
              <ul className={styles.list}>{shorts.map(row)}</ul>
            </section>
          </div>
        );
      }}
    </FetchedView>
  );
}

/** How the market followed, or the first tracked one, has done in this month and on this
 *  weekday, with every month's bars when there is room. */
function SeasonalityModule({ size, market, days }: ModuleContext) {
  const shown = marketOrDefault(market);
  const stats = useFetched(
    (signal) => fetchSeasonality(shown, signal),
    "We couldn't load seasonality.",
    shown,
  );
  return (
    <FetchedView
      state={days ? stats.state : { kind: "loading" }}
      label="Loading seasonality"
      sample={FIGURES_SAMPLE}
      problem={problem}
      onRetry={stats.reload}
    >
      {(data) => {
        if (!data || !days)
          return <Quiet>{symbolOf(shown)}'s seasons are not worked out yet.</Quiet>;
        const season = seasonOf(days.day);
        const month = data.stats.months[season.month]!;
        const weekday = data.stats.weekdays[season.weekday]!;
        return (
          <div className={styles.stack}>
            <MarketName market={shown} />
            <Stats look="pairs">
              <Stat
                label={MONTH_LONG_NAMES[season.month]!}
                value={month.samples ? formatSignedPercent(month.mean_pct) : "Too little history"}
                note={month.samples ? yearsUp(month) : ""}
                side={sideOf(month.samples ? month.mean_pct : null)}
              />
              <Stat
                label={`${WEEKDAY_NAMES[season.weekday]}s`}
                value={
                  weekday.samples ? formatSignedPercent(weekday.mean_pct, 2) : "Too little history"
                }
                note={weekday.samples ? yearsUp(weekday, "weeks") : ""}
                side={sideOf(weekday.samples ? weekday.mean_pct : null)}
              />
            </Stats>
            {isTall(size) ? <MonthBars stats={data.stats} month={season.month} /> : null}
          </div>
        );
      }}
    </FetchedView>
  );
}

/** How far the calendar card looks ahead. */
const AHEAD_DAYS = 45;

/** What is coming up that usually moves the market followed, each opening its day. */
function CalendarModule({ size, market, days, onEvent }: ModuleContext) {
  const now = useNow();
  const today = days?.today;
  const from = today?.getTime() ?? 0;
  const upcoming = useFetched(
    (signal) =>
      today
        ? fetchCalendar({ start_ms: from, end_ms: addDays(today, AHEAD_DAYS).getTime() }, signal)
        : new Promise<never>(() => {}),
    "We couldn't load the calendar.",
    String(from),
  );
  return (
    <FetchedView
      state={upcoming.state}
      label="Loading the calendar"
      sample={
        <RowsSample count={rowsFor(size)} columns={SIZE_SPAN[size].columns} row={CALENDAR_ROW} />
      }
      problem={problem}
      onRetry={upcoming.reload}
    >
      {(page) => {
        const next = moving(page.events, market).filter(
          (event) => event.importance !== "low" && event.at_ms >= now,
        );
        if (next.length === 0) return <Quiet>Nothing major coming up.</Quiet>;
        return (
          <FitList
            label="Coming up"
            columns={SIZE_SPAN[size].columns}
            items={next}
            render={(event) => (
              <li key={event.id}>
                <button
                  type="button"
                  className={styles.row}
                  data-kind={event.kind}
                  onClick={() => onEvent(startOfDay(new Date(event.at_ms)))}
                >
                  <span className={styles.kindDot} aria-hidden="true" />
                  <span className={styles.rowMain}>{eventShortLabel(event)}</span>
                  <span className={styles.rowFigure} data-direction="none">
                    <span className={styles.left}>{timeLeft(event.at_ms, now)}</span>
                    <span className={styles.when}>{shortDate(event.at_ms)}</span>
                  </span>
                </button>
              </li>
            )}
          />
        );
      }}
    </FetchedView>
  );
}

const MODULE_BODIES = {
  news: NewsModule,
  outlook: OutlookModule,
  positioning: PositioningModule,
  funding: FundingModule,
  seasonality: SeasonalityModule,
  calendar: CalendarModule,
} satisfies Record<ModuleId, ComponentType<ModuleContext>>;
