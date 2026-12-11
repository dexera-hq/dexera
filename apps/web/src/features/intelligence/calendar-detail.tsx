"use client";

import type {
  CalendarEvent,
  EconomicEventHistory,
  EconomicPrint,
  InstrumentId,
} from "@dexera/api-client";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { useRouter } from "next/navigation";
import { type PointerEvent, useState } from "react";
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
import { ImpactBars } from "./calendar-filters";
import { buildEraPrompt, explainEvent } from "./calendar-guide";
import {
  countryName,
  eventRegion,
  formatEconomicValue,
  formatPeriod,
  formatSurprise,
  SECTOR_LABELS,
} from "./calendar-model";
import { eventLabel, eventTime, IMPORTANCE_LABELS, NOTE_LABELS } from "./context-labels";
import { CountryFlag } from "./country-flag";
import { longDayName, shortDate } from "./day";
import { symbolOf } from "./labels";
import palette from "./palette.module.css";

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
  const where =
    region.country === "CRYPTO"
      ? "Crypto schedule"
      : `${countryName(region.country)} (${region.currency})`;
  const when = `${longDayName(new Date(event.at_ms))}, ${eventTime(event)}`;
  return `${where} · ${when}`;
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
  const router = useRouter();
  const econ = event.economic!;
  const now = useNow();
  const upcoming = event.at_ms >= now;
  const history = useFetched(
    (signal) => fetchCalendarEventHistory(econ.event_id, signal),
    "We couldn't load this release's history.",
    econ.event_id,
  );
  const actualText = formatEconomicValue(econ.actual, econ.unit, econ.multiplier, econ.digits);
  const forecastText = formatEconomicValue(econ.forecast, econ.unit, econ.multiplier, econ.digits);
  const prior = econ.revised_previous ?? econ.previous;
  const previousText = formatEconomicValue(prior, econ.unit, econ.multiplier, econ.digits);
  const unrevisedText =
    econ.revised_previous != null && econ.previous != null
      ? formatEconomicValue(econ.previous, econ.unit, econ.multiplier, econ.digits)
      : null;
  const surpriseText = formatSurprise(
    econ.actual,
    econ.forecast,
    econ.unit,
    econ.multiplier,
    econ.digits,
    econ.surprise,
    { sector: econ.sector, title: econ.title },
  );
  const askEra = () => {
    const loadedHistory = history.state.kind === "ready" ? history.state.data : null;
    stageEraPrompt(buildEraPrompt(event, loadedHistory));
    onClose();
    router.push(terminalAskHref(event.markets[0]));
  };

  return (
    <div className={styles.detail}>
      <div className={styles.detailBadges}>
        <span className={styles.detailRegion}>
          <CountryFlag country={econ.country} />
          <span>{econ.currency}</span>
        </span>
        <span className={styles.detailImpact}>
          <ImpactBars importance={event.importance} />
          <span>{IMPORTANCE_LABELS[event.importance]}</span>
        </span>
        <Badge tone="neutral">{SECTOR_LABELS[econ.sector]}</Badge>
        {upcoming ? <Badge tone="info">In {timeLeft(event.at_ms, now)}</Badge> : null}
        {event.tentative ? <Badge tone="info">Expected</Badge> : null}
      </div>

      <dl className={styles.metricsStrip}>
        <div className={styles.metricBox}>
          <dt>Actual</dt>
          <dd className={styles.metricValue} data-surprise={econ.surprise ?? undefined}>
            {actualText}
          </dd>
          {surpriseText ? <span className={styles.metricSub}>{surpriseText}</span> : null}
        </div>
        <div className={styles.metricBox}>
          <dt>Forecast</dt>
          <dd className={styles.metricValue}>{forecastText}</dd>
        </div>
        <div className={styles.metricBox}>
          <dt>Previous</dt>
          <dd className={styles.metricValue}>{previousText}</dd>
          {unrevisedText ? (
            <span className={styles.metricSub}>Revised from {unrevisedText}</span>
          ) : null}
        </div>
      </dl>

      <GuideCard event={event} />

      <FetchedView
        state={history.state}
        label="Loading release history"
        sample={<HistorySample />}
        onRetry={history.reload}
      >
        {(data) => (
          <div className={styles.historyBlock}>
            {data.partial ? (
              <div className={styles.partial}>
                <Badge tone="warning">Some dates missing</Badge>
              </div>
            ) : null}
            <HistoryChart history={data} />
            <HistoryTable history={data} />
          </div>
        )}
      </FetchedView>

      {event.markets.length > 0 ? (
        <RelatedMarkets
          markets={event.markets}
          onPick={(market) => {
            onClose();
            onMarket(market);
          }}
        />
      ) : null}

      <div className={styles.detailActions}>
        <Button type="button" variant="secondary" size="sm" onClick={askEra}>
          <BloubAvatar size={18} still />
          Ask {SITE.assistant} about this event
        </Button>
      </div>
    </div>
  );
}

/** Interactive SVG chart comparing historical Actual vs Forecast releases, oldest to newest. */
function HistoryChart({ history }: { history: EconomicEventHistory }) {
  const series = [...history.prints]
    .filter((print) => print.actual != null || print.forecast != null)
    .slice(0, 12)
    .reverse();
  const [active, setActive] = useState<number | null>(null);

  if (series.length < 2) return null;

  const width = 460;
  const height = 148;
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
  const shownActual = formatEconomicValue(
    shown.actual,
    history.unit,
    history.multiplier,
    history.digits,
  );
  const shownForecast = formatEconomicValue(
    shown.forecast,
    history.unit,
    history.multiplier,
    history.digits,
  );
  const shownSurprise = formatSurprise(
    shown.actual,
    shown.forecast,
    history.unit,
    history.multiplier,
    history.digits,
    shown.surprise,
    { sector: history.sector, title: history.title },
  );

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

      <svg
        className={styles.historySvg}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${history.title} actual versus forecast across ${series.length} releases`}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActive(null)}
      >
        {lo < 0 && hi > 0 ? (
          <line className={styles.chartZero} x1={padX} x2={width - padX} y1={yOf(0)} y2={yOf(0)} />
        ) : null}
        {linePath ? <path className={styles.chartLine} d={linePath} /> : null}
        {series.map((point, index) => {
          const cx = xOf(index);
          const selected = (active ?? series.length - 1) === index;
          const actY = point.actual != null ? yOf(point.actual) : null;
          const fcstY = point.forecast != null ? yOf(point.forecast) : null;
          const label = `${shortDate(point.at_ms)}: actual ${formatEconomicValue(
            point.actual,
            history.unit,
            history.multiplier,
            history.digits,
          )}, forecast ${formatEconomicValue(
            point.forecast,
            history.unit,
            history.multiplier,
            history.digits,
          )}`;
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
          {history.prints.slice(0, 12).map((print) => {
            const actual = formatEconomicValue(
              print.actual,
              history.unit,
              history.multiplier,
              history.digits,
            );
            const forecast = formatEconomicValue(
              print.forecast,
              history.unit,
              history.multiplier,
              history.digits,
            );
            const prev = formatEconomicValue(
              print.revised_previous ?? print.previous,
              history.unit,
              history.multiplier,
              history.digits,
            );
            return (
              <tr key={print.id}>
                <td className={styles.historyDate}>
                  {shortDate(print.at_ms)}
                  <span className={styles.historyTime}>{formatTime(print.at_ms)}</span>
                </td>
                <td>{formatPeriod(print.period_ms, true) ?? "—"}</td>
                <td className={styles.historyNum} data-surprise={print.surprise ?? undefined}>
                  {actual}
                </td>
                <td className={styles.historyNum}>{forecast}</td>
                <td className={styles.historyNum}>{prev}</td>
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
  const router = useRouter();
  const now = useNow();
  const upcoming = event.at_ms >= now;
  const region = eventRegion(event);
  const askEra = () => {
    stageEraPrompt(buildEraPrompt(event));
    onClose();
    router.push(terminalAskHref(event.markets[0]));
  };
  return (
    <div className={styles.detail}>
      <div className={styles.detailBadges}>
        <span className={styles.detailRegion}>
          <CountryFlag country={region.country} />
          <span>{region.currency}</span>
        </span>
        <span className={styles.detailImpact}>
          <ImpactBars importance={event.importance} />
          <span>{IMPORTANCE_LABELS[event.importance]}</span>
        </span>
        {event.note ? <Badge tone="neutral">{NOTE_LABELS[event.note]}</Badge> : null}
        {upcoming ? <Badge tone="info">In {timeLeft(event.at_ms, now)}</Badge> : null}
        {event.tentative ? <Badge tone="info">Expected</Badge> : null}
      </div>

      <GuideCard event={event} />

      {event.markets.length > 0 ? (
        <RelatedMarkets
          markets={event.markets}
          onPick={(market) => {
            onClose();
            onMarket(market);
          }}
        />
      ) : null}

      <div className={styles.detailActions}>
        <Button type="button" variant="secondary" size="sm" onClick={askEra}>
          <BloubAvatar size={18} still />
          Ask {SITE.assistant} about this event
        </Button>
        {event.kind === "positioning_release" ? (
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
        ) : null}
      </div>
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
        {markets.slice(0, 10).map((market) => (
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

function HistorySample() {
  return (
    <div className={styles.historyBlock}>
      <div className={styles.chartSkeleton} skullet-block="" />
      <div className={styles.tableSkeleton} skullet-block="" />
    </div>
  );
}
