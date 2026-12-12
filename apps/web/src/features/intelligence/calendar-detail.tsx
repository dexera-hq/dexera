"use client";

import type {
  CalendarEvent,
  EconomicEventHistory,
  EconomicPrint,
  InstrumentId,
} from "@dexera/api-client";
import {
  ArrowRight01Icon,
  ArrowUp02Icon,
  ArrowUpRight01Icon,
  ChartLineData01Icon,
  LeftToRightListBulletIcon,
} from "@hugeicons/core-free-icons";
import { useRouter } from "next/navigation";
import { type FormEvent, type PointerEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { BloubAvatar } from "@/components/bloub/bloub-avatar";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { Icon } from "@/components/icon/icon";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { stageEraPrompt, terminalAskHref } from "@/lib/assistant-handoff";
import { SITE } from "@/lib/site";
import { formatTime, timeLeft } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { useNow } from "@/lib/use-now";
import { fetchCalendarEventHistory } from "./api";
import styles from "./calendar.module.css";
import { buildEraPrompt, eraQuestions, explainEvent } from "./calendar-guide";
import {
  eventRegion,
  formatEconomicValue,
  formatPeriod,
  formatSurprise,
  IMPORTANCE_SHORT,
  isCrypto,
  NO_FIGURE,
  printText,
  regionName,
  SECTOR_LABELS,
} from "./calendar-model";
import { EventTags, ImpactBars, SECTOR_ICONS } from "./calendar-parts";
import { eventLabel, eventTime } from "./context-labels";
import { CountryFlag } from "./country-flag";
import { longDayName, shortDate } from "./day";
import { type IconOption, IconToggle } from "./icon-toggle";
import { symbolOf } from "./labels";
import palette from "./palette.module.css";

/** Past releases the chart and table go back. */
const HISTORY_PRINTS = 12;
/** Markets the dialog offers to open. */
const RELATED_MARKETS = 10;

/** Detail dialog for a clicked calendar event: shows live release metrics, an interactive
 *  Actual-vs-Forecast historical SVG chart, recent prints table and related Dexera markets. */
export function CalendarEventDialog({
  event,
  onClose,
  onMarket,
  onPositioning,
}: {
  event: CalendarEvent | null;
  onClose: () => void;
  onMarket: (market: InstrumentId) => void;
  onPositioning: () => void;
}) {
  return (
    <Dialog
      open={event !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {event ? (
        <DialogContent
          title={eventLabel(event)}
          description={detailSubtitle(event)}
          className={`${palette.palette} ${styles.dialogContent}`}
          data-size={event.economic ? "wide" : "medium"}
        >
          {event.economic ? (
            <EconomicDetail event={event} onMarket={onMarket} onClose={onClose} />
          ) : (
            <ScheduleDetail
              event={event}
              onMarket={onMarket}
              onPositioning={onPositioning}
              onClose={onClose}
            />
          )}
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function detailSubtitle(event: CalendarEvent): string {
  const region = eventRegion(event);
  const where = isCrypto(region) ? "Crypto" : region.currency;
  return `${where} · ${longDayName(new Date(event.at_ms))}, ${eventTime(event)}`;
}

/** What the dialog's actions do: ask Era about the event in the terminal, or open a market.
 *  Either closes the dialog first. */
function useLeave(
  event: CalendarEvent,
  onClose: () => void,
  onMarket: (market: InstrumentId) => void,
) {
  const router = useRouter();
  return {
    ask: (question: string, history: EconomicEventHistory | null = null) => {
      stageEraPrompt(buildEraPrompt(event, history, question));
      onClose();
      router.push(terminalAskHref(event.markets[0]));
    },
    market: (market: InstrumentId) => {
      onClose();
      onMarket(market);
    },
  };
}

function EconomicDetail({
  event,
  onMarket,
  onClose,
}: {
  event: CalendarEvent;
  onMarket: (market: InstrumentId) => void;
  onClose: () => void;
}) {
  const econ = event.economic!;
  const now = useNow();
  const upcoming = event.at_ms >= now;
  const leave = useLeave(event, onClose, onMarket);
  const history = useFetched(
    (signal) => fetchCalendarEventHistory(econ.event_id, signal),
    "We couldn't load this release's history.",
    econ.event_id,
  );
  const figures = printText(econ, econ);

  return (
    <div className={styles.detail} data-wide="">
      <div className={styles.detailMain}>
        <dl className={styles.metricsStrip}>
          <div className={styles.metricBox} data-lead="">
            <dt>Actual</dt>
            <dd className={styles.metricValue} data-surprise={econ.surprise ?? undefined}>
              {figures.actual}
            </dd>
            {figures.surprise ? (
              <dd className={styles.metricSub}>{figures.surprise}</dd>
            ) : upcoming ? (
              <dd className={styles.metricSub}>Out in {timeLeft(event.at_ms, now)}</dd>
            ) : null}
          </div>
          <div className={styles.metricBox}>
            <dt>Forecast</dt>
            <dd className={styles.metricValue}>{figures.forecast}</dd>
          </div>
          <div className={styles.metricBox}>
            <dt>Previous</dt>
            <dd className={styles.metricValue}>{figures.previous}</dd>
            {figures.unrevised ? (
              <dd className={styles.metricSub}>Revised from {figures.unrevised}</dd>
            ) : null}
          </div>
        </dl>

        <div className={styles.historySlot}>
          <FetchedView
            state={history.state}
            label="Loading release history"
            sample={<HistorySample />}
            fill
            onRetry={history.reload}
          >
            {(data) => <History history={data} />}
          </FetchedView>
        </div>
      </div>

      <aside className={styles.detailAside}>
        <Facts event={event} now={now} />
        <GuideCard event={event} />
        {event.markets.length > 0 ? (
          <RelatedMarkets markets={event.markets} onPick={leave.market} />
        ) : null}
        <AskEra
          questions={eraQuestions(event, econ.actual != null || !upcoming)}
          onAsk={(question) =>
            leave.ask(question, history.state.kind === "ready" ? history.state.data : null)
          }
        />
      </aside>
    </div>
  );
}

type HistoryView = "chart" | "table";

/** Past releases as a chart or a table, like the calendar's own view switch. */
const HISTORY_VIEWS = [
  { value: "chart", label: "Chart", icon: ChartLineData01Icon },
  { value: "table", label: "Table", icon: LeftToRightListBulletIcon },
] as const satisfies readonly IconOption<HistoryView>[];

/**
 * Era as a small panel rather than a button: its avatar watching, a few questions that fit the
 * event, and a field for one's own. Any of them opens the terminal with the event attached.
 */
function AskEra({
  questions,
  onAsk,
}: {
  questions: readonly string[];
  onAsk: (question: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [eager, setEager] = useState(false);
  const titleId = useId();
  const submit = (formEvent: FormEvent) => {
    formEvent.preventDefault();
    if (draft.trim()) onAsk(draft);
  };
  return (
    <section
      className={styles.askEra}
      aria-labelledby={titleId}
      onPointerEnter={() => setEager(true)}
      onPointerLeave={() => setEager(false)}
      onFocus={() => setEager(true)}
      onBlur={(blurEvent) => {
        if (!blurEvent.currentTarget.contains(blurEvent.relatedTarget)) setEager(false);
      }}
    >
      <header className={styles.askEraHead}>
        <BloubAvatar size={28} follow expression={eager ? "excited" : "happy"} />
        <h3 id={titleId} className={styles.askEraTitle}>
          Ask {SITE.assistant}
        </h3>
      </header>
      <ul className={styles.askEraList}>
        {questions.map((question) => (
          <li key={question}>
            <button type="button" className={styles.askEraQuestion} onClick={() => onAsk(question)}>
              <span>{question}</span>
              <Icon icon={ArrowUpRight01Icon} size={14} className={styles.askEraArrow} />
            </button>
          </li>
        ))}
      </ul>
      <form className={styles.askEraForm} onSubmit={submit}>
        <input
          className={styles.askEraInput}
          value={draft}
          onChange={(changeEvent) => setDraft(changeEvent.target.value)}
          placeholder="Ask your own question"
          aria-label={`Ask ${SITE.assistant} about this event`}
          maxLength={400}
        />
        <button
          type="submit"
          className={styles.askEraSend}
          aria-label="Send"
          disabled={draft.trim().length === 0}
        >
          <Icon icon={ArrowUp02Icon} size={14} />
        </button>
      </form>
    </section>
  );
}

/** The recent prints with a figure to plot, oldest first. */
const chartedPrints = (history: EconomicEventHistory): EconomicPrint[] =>
  history.prints
    .filter((print) => print.actual != null || print.forecast != null)
    .slice(0, HISTORY_PRINTS)
    .reverse();

/** Past releases as a chart or a table, one at a time, so the dialog stays short. A chart
 *  needs two prints to draw a line, so fewer only show the table. */
function History({ history }: { history: EconomicEventHistory }) {
  const series = chartedPrints(history);
  const chartable = series.length >= 2;
  const [view, setView] = useState<HistoryView>(chartable ? "chart" : "table");
  if (history.prints.length === 0) return null;
  return (
    <section className={styles.historyBlock} aria-label="Past releases">
      <header className={styles.historyHead}>
        <h3 className={styles.historyTitle}>Past releases</h3>
        {history.partial ? <Badge tone="warning">Some dates missing</Badge> : null}
        {chartable ? (
          <IconToggle
            label="Past releases as"
            className={styles.historySwitch}
            options={HISTORY_VIEWS}
            value={view}
            onChange={setView}
          />
        ) : null}
      </header>
      {view === "chart" && chartable ? (
        <HistoryChart history={history} series={series} />
      ) : (
        <HistoryTable history={history} />
      )}
    </section>
  );
}

/** Where, how much it matters, what it is about and when, as a short list. */
function Facts({ event, now }: { event: CalendarEvent; now: number }) {
  const region = eventRegion(event);
  const econ = event.economic;
  const period = econ ? formatPeriod(econ.period_ms, true) : null;
  const upcoming = event.at_ms >= now;
  return (
    <dl className={styles.facts}>
      <div className={styles.fact}>
        <dt>Region</dt>
        <dd>
          <CountryFlag country={region.country} size="sm" />
          <span>
            {regionName(region)}
            {isCrypto(region) ? null : <span className={styles.factMuted}> {region.currency}</span>}
          </span>
        </dd>
      </div>
      <div className={styles.fact}>
        <dt>Impact</dt>
        <dd>
          <ImpactBars importance={event.importance} />
          <span>{IMPORTANCE_SHORT[event.importance]}</span>
        </dd>
      </div>
      {econ ? (
        <div className={styles.fact}>
          <dt>Topic</dt>
          <dd>
            <Icon icon={SECTOR_ICONS[econ.sector]} size={14} />
            <span>{SECTOR_LABELS[econ.sector]}</span>
          </dd>
        </div>
      ) : null}
      {period ? (
        <div className={styles.fact}>
          <dt>Period</dt>
          <dd>{period}</dd>
        </div>
      ) : null}
      <div className={styles.fact}>
        <dt>{upcoming ? "Starts in" : "Released"}</dt>
        <dd>
          {upcoming ? timeLeft(event.at_ms, now) : `${shortDate(event.at_ms)}, ${eventTime(event)}`}
          <EventTags event={event} />
        </dd>
      </div>
    </dl>
  );
}

/** The chart area's size in pixels, followed as the dialog resizes. */
function usePlotSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 460, height: 168 });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      if (width > 0 && height > 0) {
        setSize((prev) =>
          prev.width === width && prev.height === height ? prev : { width, height },
        );
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

/** Interactive SVG chart comparing historical Actual vs Forecast releases, oldest to newest. */
function HistoryChart({
  history,
  series,
}: {
  history: EconomicEventHistory;
  /** The prints to plot, oldest first: at least two. */
  series: readonly EconomicPrint[];
}) {
  const [active, setActive] = useState<number | null>(null);
  const [plot, size] = usePlotSize();

  // The plot fills whatever height the dialog leaves it, drawn in its own pixels so dots stay round.
  const { width, height } = size;
  const padX = 20;
  const padY = 18;
  const values = series.flatMap((point) =>
    [point.actual, point.forecast].filter((v): v is number => v != null && Number.isFinite(v)),
  );
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = Math.max(1e-6, maxVal - minVal);
  const lo = minVal - span * 0.14;
  const hi = maxVal + span * 0.14;

  const xOf = (index: number) =>
    padX + (index / Math.max(1, series.length - 1)) * (width - padX * 2);
  const yOf = (value: number) =>
    height - padY - ((value - lo) / Math.max(1e-6, hi - lo)) * (height - padY * 2);

  const actualPoints = series
    .map((point, index) => (point.actual != null ? { x: xOf(index), y: yOf(point.actual) } : null))
    .filter((pt): pt is { x: number; y: number } => pt !== null);
  const linePath = actualPoints
    .map((pt, index) => `${index === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");

  const shown: EconomicPrint = series[active ?? series.length - 1]!;
  const shownActual = formatEconomicValue(shown.actual, history);
  const shownForecast = formatEconomicValue(shown.forecast, history);
  const shownSurprise = formatSurprise(shown, history);

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * width;
    const clamped = Math.max(padX, Math.min(width - padX, svgX));
    const ratio = (clamped - padX) / Math.max(1, width - padX * 2);
    const nearest = Math.round(ratio * (series.length - 1));
    setActive((prev) => (prev === nearest ? prev : nearest));
  };

  return (
    <figure className={styles.chartFigure}>
      <figcaption className={styles.chartHeader}>
        <div className={styles.chartHeaderTop}>
          <strong className={styles.chartDate}>{shortDate(shown.at_ms)}</strong>
          <span className={styles.chartLegend} aria-hidden="true">
            <span className={styles.legendItem}>
              <span className={styles.legendActual} /> Actual
            </span>
            <span className={styles.legendItem}>
              <span className={styles.legendForecast} /> Forecast
            </span>
          </span>
        </div>
        <div className={styles.chartReadout}>
          <span>
            Actual <strong data-surprise={shown.surprise ?? undefined}>{shownActual}</strong>
          </span>
          <span>Forecast {shownForecast}</span>
          {shownSurprise ? <span className={styles.chartDelta}>{shownSurprise}</span> : null}
        </div>
      </figcaption>

      <div ref={plot} className={styles.chartPlot}>
        <svg
          className={styles.historySvg}
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${history.title} actual versus forecast across ${series.length} releases`}
          onPointerMove={onPointerMove}
          onPointerLeave={() => setActive(null)}
        >
          {lo < 0 && hi > 0 ? (
            <line
              className={styles.chartZero}
              x1={padX}
              x2={width - padX}
              y1={yOf(0)}
              y2={yOf(0)}
            />
          ) : null}
          {linePath ? <path className={styles.chartLine} d={linePath} /> : null}
          {series.map((point, index) => {
            const cx = xOf(index);
            const selected = (active ?? series.length - 1) === index;
            const actY = point.actual != null ? yOf(point.actual) : null;
            const fcstY = point.forecast != null ? yOf(point.forecast) : null;
            const label = `${shortDate(point.at_ms)}: actual ${formatEconomicValue(point.actual, history)}, forecast ${formatEconomicValue(point.forecast, history)}`;
            return (
              <g
                key={point.id}
                tabIndex={0}
                role="button"
                aria-label={label}
                className={styles.chartPointGroup}
                onFocus={() => setActive(index)}
              >
                {selected ? (
                  <line
                    className={styles.chartGuide}
                    x1={cx}
                    x2={cx}
                    y1={padY / 2}
                    y2={height - padY / 2}
                  />
                ) : null}
                {fcstY != null ? (
                  <circle
                    className={styles.chartForecastDot}
                    cx={cx}
                    cy={fcstY}
                    r={selected ? 4.5 : 3.5}
                  />
                ) : null}
                {actY != null ? (
                  <circle
                    className={styles.chartActualDot}
                    data-surprise={point.surprise ?? undefined}
                    cx={cx}
                    cy={actY}
                    r={selected ? 5 : 3.75}
                  />
                ) : null}
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}

function HistoryTable({ history }: { history: EconomicEventHistory }) {
  if (history.prints.length === 0) return null;
  return (
    <div className={styles.historyTableWrap}>
      <table className={styles.historyTable}>
        <thead>
          <tr>
            <th>Release</th>
            <th>Period</th>
            <th className={styles.numHead}>Actual</th>
            <th className={styles.numHead}>Forecast</th>
            <th className={styles.numHead}>Previous</th>
          </tr>
        </thead>
        <tbody>
          {history.prints.slice(0, HISTORY_PRINTS).map((print) => {
            const figures = printText(print, history);
            return (
              <tr key={print.id}>
                <td className={styles.historyDate}>
                  {shortDate(print.at_ms)}
                  <span className={styles.historyTime}>{formatTime(print.at_ms)}</span>
                </td>
                <td>{formatPeriod(print.period_ms, true) ?? NO_FIGURE}</td>
                <td className={styles.historyNum} data-surprise={print.surprise ?? undefined}>
                  {figures.actual}
                </td>
                <td className={styles.historyNum}>{figures.forecast}</td>
                <td className={styles.historyNum}>{figures.previous}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ScheduleDetail({
  event,
  onMarket,
  onPositioning,
  onClose,
}: {
  event: CalendarEvent;
  onMarket: (market: InstrumentId) => void;
  onPositioning: () => void;
  onClose: () => void;
}) {
  const now = useNow();
  const upcoming = event.at_ms >= now;
  const leave = useLeave(event, onClose, onMarket);
  return (
    <div className={styles.detail} data-wide="">
      <div className={styles.detailMain}>
        <Facts event={event} now={now} />
        {event.markets.length > 0 ? (
          <RelatedMarkets markets={event.markets} onPick={leave.market} />
        ) : null}
      </div>
      <aside className={styles.detailAside}>
        <GuideCard event={event} />
        <AskEra
          questions={eraQuestions(event, !upcoming)}
          onAsk={(question) => leave.ask(question)}
        />
        {event.kind === "positioning_release" ? (
          <div className={styles.detailActions}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                onClose();
                onPositioning();
              }}
            >
              Open Positioning
              <Icon icon={ArrowRight01Icon} size={14} />
            </Button>
          </div>
        ) : null}
      </aside>
    </div>
  );
}

function GuideCard({ event }: { event: CalendarEvent }) {
  const guide = explainEvent(event);
  return (
    <section className={styles.guideCard} aria-label="What this event means">
      <dl className={styles.guideList}>
        <div className={styles.guideRow}>
          <dt className={styles.guideTerm}>What it measures</dt>
          <dd className={styles.guideText}>{guide.measures}</dd>
        </div>
        <div className={styles.guideRow}>
          <dt className={styles.guideTerm}>Why traders watch it</dt>
          <dd className={styles.guideText}>{guide.reaction}</dd>
        </div>
      </dl>
    </section>
  );
}

function RelatedMarkets({
  markets,
  onPick,
}: {
  markets: readonly InstrumentId[];
  onPick: (market: InstrumentId) => void;
}) {
  return (
    <section className={styles.related} aria-label="Related markets">
      <h3 className={styles.relatedTitle}>Usually moves</h3>
      <div className={styles.relatedList}>
        {markets.slice(0, RELATED_MARKETS).map((market) => (
          <button
            key={market}
            type="button"
            className={styles.marketPill}
            onClick={() => onPick(market)}
          >
            <MarketLogo market={market} size={20} />
            <span>{symbolOf(market)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Filler heights for the skeleton's dots, so it reads as a chart before any figure is in. */
const SAMPLE_DOTS = [58, 46, 62, 40, 52, 34, 44, 30, 48, 38, 26, 36];

/** The history's own layout: its title and switch, the chart's header and a row of dots. */
function HistorySample() {
  return (
    <div className={styles.historyBlock}>
      <div className={styles.historyHead}>
        <p className={styles.historyTitle}>Past releases</p>
        <span className={styles.historySwitchSample} skullet-block="" />
      </div>
      <div className={styles.chartFigure}>
        <div className={styles.chartHeader}>
          <div className={styles.chartHeaderTop}>
            <span className={styles.chartDate}>Some day</span>
            <span className={styles.chartLegend}>Actual and forecast</span>
          </div>
          <div className={styles.chartReadout}>Actual value and forecast value</div>
        </div>
        <div className={`${styles.chartPlot} ${styles.chartSample}`}>
          {SAMPLE_DOTS.map((height, index) => (
            <span
              key={index}
              className={styles.chartSampleDot}
              style={{ insetBlockEnd: `${height}%` }}
              skullet-block=""
            />
          ))}
        </div>
      </div>
    </div>
  );
}
