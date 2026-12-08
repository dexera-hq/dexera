"use client";

import type {
  CalendarEvent,
  CotMarket,
  FactorKind,
  ImpactDirection,
  InstrumentId,
  MarketOutlook,
  MarketPulse,
  NewsOverview,
} from "@dexera/api-client";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  ArrowUpDownIcon,
  HelpCircleIcon,
} from "@hugeicons/core-free-icons";
import { type CSSProperties, type ReactNode, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Icon } from "@/components/icon/icon";
import { formatTime, startOfDay } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import {
  CROWDING_LABELS,
  CROWDING_SIDE,
  EVENT_LABELS,
  ordinal,
  REGIME_LABELS,
  signedPct,
  signOf,
} from "./context-labels";
import { timeLeft } from "./day";
import { HourAxis } from "./hour-axis";
import { DIRECTION_LABELS, leanOf, storyCount } from "./labels";
import { Hours, hourLine, leanSummary } from "./market-day";
import styles from "./market-detail.module.css";

const VERDICT_ICONS = {
  up: ArrowUp01Icon,
  down: ArrowDown01Icon,
  mixed: ArrowUpDownIcon,
  unclear: HelpCircleIcon,
} as const satisfies Record<ImpactDirection, unknown>;

/** How sure the outlook is, as pips out of three and a word, from its share of the most it can say. */
function confidenceOf(confidence: number, max: number) {
  const share = confidence / Math.max(1, max);
  if (share >= 2 / 3) return { pips: 3, word: "Firm" };
  if (share >= 1 / 3) return { pips: 2, word: "Moderate" };
  if (share > 0) return { pips: 1, word: "Weak" };
  return { pips: 0, word: "No conviction" };
}

const monthShort = new Intl.DateTimeFormat(undefined, { month: "short" });
const monthLong = new Intl.DateTimeFormat(undefined, { month: "long", timeZone: "UTC" });
const weekdayLong = new Intl.DateTimeFormat(undefined, { weekday: "long" });

/** Everything about one market's day. With an outlook: the verdict, each signal behind it on a
 *  row that leads to its tab, and the next event as a ticket into the calendar. Without one: the
 *  day's news by hour. */
export function MarketDetail({
  market,
  overview,
  busiest,
  now,
  outlook,
  maxConfidence,
  onPick,
  onPositioning,
  onSeasonality,
  onCalendar,
}: {
  market: MarketPulse;
  overview: NewsOverview;
  busiest: number;
  now: number;
  outlook: MarketOutlook | undefined;
  maxConfidence: number;
  onPick: (market: InstrumentId) => void;
  onPositioning: (market: CotMarket) => void;
  onSeasonality: (market: InstrumentId) => void;
  onCalendar: (day: Date) => void;
}) {
  if (!outlook)
    return (
      <NewsDay market={market} overview={overview} busiest={busiest} now={now} onPick={onPick} />
    );
  const pull = (kind: FactorKind) =>
    outlook.factors.find((factor) => factor.kind === kind)?.direction;
  const { positioning, seasonality, volatility } = outlook;
  const quiet = market.articles === 0;
  const futures = positioning?.market;
  const confidence = confidenceOf(outlook.confidence, maxConfidence);
  const newsLean = pull("news") ?? leanOf(market.net);
  const seasonLean = pull("seasonality");
  return (
    <div className={styles.detail}>
      <section className={styles.verdict} data-direction={outlook.lean} aria-label="Outlook">
        <span className={styles.verdictMark}>
          <Icon icon={VERDICT_ICONS[outlook.lean]} size={22} />
        </span>
        <span className={styles.verdictText}>
          <span className={styles.verdictLabel}>Outlook</span>
          <span className={styles.verdictWord}>{DIRECTION_LABELS[outlook.lean]}</span>
        </span>
        <span
          className={styles.conviction}
          role="img"
          aria-label={`${confidence.word}, confidence ${outlook.confidence} of ${maxConfidence}`}
        >
          <span className={styles.pips} aria-hidden="true">
            {[1, 2, 3].map((pip) => (
              <span key={pip} data-on={pip <= confidence.pips || undefined} />
            ))}
          </span>
          <span aria-hidden="true">{confidence.word}</span>
        </span>
      </section>

      <ul className={styles.signals} aria-label="Signals">
        <Signal
          label="News"
          detail={quiet ? "No stories" : `${market.down} down, ${market.up} up`}
          value={leanSummary(market)}
          direction={newsLean}
          visual={
            <span className={styles.hoursMini}>
              <Hours
                buckets={market.buckets}
                busiest={busiest}
                start={overview.start_ms}
                now={now}
              />
            </span>
          }
          action={
            quiet ? undefined : { label: "Read the stories", run: () => onPick(market.instrument) }
          }
        />
        <Signal
          label="Positioning"
          detail={positioning ? `${ordinal(positioning.percentile)} percentile` : "Not followed"}
          value={positioning ? CROWDING_LABELS[positioning.crowding] : "None"}
          direction={
            positioning ? (pull("positioning") ?? CROWDING_SIDE[positioning.crowding]) : undefined
          }
          visual={positioning ? <Gauge at={positioning.percentile} centered /> : null}
          action={
            futures ? { label: "Open positioning", run: () => onPositioning(futures) } : undefined
          }
        />
        <Signal
          label={
            seasonality ? monthLong.format(Date.UTC(2026, seasonality.month - 1, 1)) : "Season"
          }
          detail={
            seasonality && seasonality.month_samples > 0
              ? `Up in ${seasonality.month_hit_rate}% of years`
              : "Too little history"
          }
          value={
            seasonality && seasonality.month_samples > 0
              ? seasonLean === "up"
                ? "Often strong"
                : seasonLean === "down"
                  ? "Often weak"
                  : signedPct(seasonality.month_mean_pct)
              : "None"
          }
          direction={
            seasonLean ??
            (seasonality && seasonality.month_samples > 0
              ? signOf(seasonality.month_mean_pct)
              : undefined)
          }
          visual={
            seasonality && seasonality.month_samples > 0 ? (
              <Gauge at={seasonality.month_hit_rate} centered />
            ) : null
          }
          action={{ label: "Open seasonality", run: () => onSeasonality(market.instrument) }}
        />
        <Signal
          label="Volatility"
          detail={volatility ? `${volatility.d30_pct.toFixed(0)}% over 30 days` : "Not worked out"}
          value={volatility ? REGIME_LABELS[volatility.regime] : "None"}
          direction={pull("volatility")}
          visual={volatility ? <Gauge at={volatility.percentile} /> : null}
        />
      </ul>

      {outlook.next_event ? (
        <EventTicket event={outlook.next_event} onCalendar={onCalendar} />
      ) : null}
    </div>
  );
}

/** One signal behind the outlook: what it is, a small picture of it, what it says in a word, and
 *  where to read more when there is a tab for it. Its word takes the color of the way it pulls. */
function Signal({
  label,
  detail,
  value,
  direction,
  visual,
  action,
}: {
  label: string;
  detail: string;
  value: string;
  direction: ImpactDirection | "up" | "down" | undefined;
  visual: ReactNode;
  action?: { label: string; run: () => void };
}) {
  const body = (
    <>
      <span className={styles.signalName}>
        <span className={styles.signalLabel}>{label}</span>
        <span className={styles.signalDetail}>{detail}</span>
      </span>
      <span className={styles.signalVisual} aria-hidden="true">
        {visual}
      </span>
      <span className={styles.signalValue} data-direction={direction}>
        {value}
      </span>
      <span className={styles.signalGo} aria-hidden="true">
        {action ? <Icon icon={ArrowRight01Icon} size={16} /> : null}
      </span>
    </>
  );
  return (
    <li>
      {action ? (
        <button
          type="button"
          className={styles.signal}
          aria-label={`${label}: ${value}, ${detail.toLowerCase()}. ${action.label}`}
          onClick={action.run}
        >
          {body}
        </button>
      ) : (
        <div className={styles.signal}>{body}</div>
      )}
    </li>
  );
}

/** Where a figure sits from 0 to 100, as a dot on a track. `centered` marks the middle, for
 *  figures whose middle means neither way. */
function Gauge({ at, centered = false }: { at: number; centered?: boolean }) {
  const clamped = Math.min(100, Math.max(0, at));
  return (
    <span
      className={styles.gauge}
      data-centered={centered || undefined}
      style={{ "--at": `${clamped}%` } as CSSProperties}
    >
      <span className={styles.gaugeFill} />
      <span className={styles.gaugeDot} />
    </span>
  );
}

/** The next scheduled event, as a ticket: its date on a stub, what it is and when, and the time
 *  left. Opening it shows its day in the calendar. */
function EventTicket({
  event,
  onCalendar,
}: {
  event: CalendarEvent;
  onCalendar: (day: Date) => void;
}) {
  const now = useNow(30_000);
  const at = new Date(event.at_ms);
  const left = timeLeft(event.at_ms, now);
  return (
    <button
      type="button"
      className={styles.ticket}
      data-kind={event.kind}
      aria-label={`Next: ${EVENT_LABELS[event.kind]}, ${weekdayLong.format(at)} at ${formatTime(event.at_ms)}, in ${left}. Show it in the calendar.`}
      onClick={() => onCalendar(startOfDay(at))}
    >
      <span className={styles.stub} aria-hidden="true">
        <span className={styles.stubMonth}>{monthShort.format(at)}</span>
        <span className={styles.stubDay}>{at.getDate()}</span>
      </span>
      <span className={styles.ticketBody} aria-hidden="true">
        <span className={styles.ticketTitle}>{EVENT_LABELS[event.kind]}</span>
        <span className={styles.ticketWhen}>
          {weekdayLong.format(at)} at {formatTime(event.at_ms)}
        </span>
      </span>
      <span className={styles.ticketLeft} aria-hidden="true">
        {left}
      </span>
    </button>
  );
}

/** A day without an outlook: which way its news leaned, hour by hour, and the way to its stories. */
function NewsDay({
  market,
  overview,
  busiest,
  now,
  onPick,
}: {
  market: MarketPulse;
  overview: NewsOverview;
  busiest: number;
  now: number;
  onPick: (market: InstrumentId) => void;
}) {
  const [hour, setHour] = useState<number | null>(null);
  const line = hour === null ? null : hourLine(overview, market, hour, now);
  const lean = leanOf(market.net);
  return (
    <div className={styles.detail}>
      <section className={styles.verdict} data-direction={lean ?? "unclear"} aria-label="News">
        <span className={styles.verdictMark}>
          <Icon icon={VERDICT_ICONS[lean ?? "mixed"]} size={22} />
        </span>
        <span className={styles.verdictText}>
          <span className={styles.verdictLabel}>{storyCount(market.articles)}</span>
          <span className={styles.verdictWord}>{leanSummary(market)}</span>
        </span>
        <span className={styles.conviction}>
          {market.down} down, {market.up} up
        </span>
      </section>
      <div className={styles.newsHours}>
        <Hours
          buckets={market.buckets}
          busiest={busiest}
          start={overview.start_ms}
          now={now}
          active={hour}
          onActive={setHour}
        />
        {line ? (
          <span className={styles.readout} aria-hidden="true">
            <span>{line.time}</span>
            <span data-direction={line.lean}>{line.text}</span>
          </span>
        ) : (
          <HourAxis start={overview.start_ms} />
        )}
      </div>
      <Button size="sm" className={styles.read} onClick={() => onPick(market.instrument)}>
        Read the stories
      </Button>
    </div>
  );
}
