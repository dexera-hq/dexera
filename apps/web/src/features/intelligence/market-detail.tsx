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
import { ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { type ReactNode, useState } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Icon } from "@/components/icon/icon";
import { formatSignedPercent, ordinal } from "@/lib/market-format";
import { startOfDay, timeLeft } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { Track } from "./context-charts";
import {
  CROWDING_LABELS,
  CROWDING_SIDE,
  eventLabel,
  eventTime,
  REGIME_LABELS,
} from "./context-labels";
import { MONTH_LONG_NAMES, MONTH_NAMES, weekdayName } from "./day";
import { DIRECTION_ICONS } from "./direction";
import { fundingDetail } from "./funding-model";
import { HourAxis } from "./hour-axis";
import { type Side, sideOf, sideOfDirection, storyCount } from "./labels";
import { confidenceWord, FactorBreakdown, LEAN_LABELS } from "./lean";
import { Hours, hourLine, leanSummary } from "./market-day";
import styles from "./market-detail.module.css";

/** Where a market's detail leads: its stories in the feed, its futures in Positioning, its
 *  seasons in Seasonality, its funding in Funding and a day in Calendar. */
export type MarketLinks = {
  stories: (market: InstrumentId) => void;
  positioning: (market: CotMarket) => void;
  seasonality: (market: InstrumentId) => void;
  calendar: (day: Date) => void;
  funding: (market: InstrumentId) => void;
};

/** What a month that leans one way has often been. */
const SEASON_WORDS = { up: "Often strong", down: "Often weak" } satisfies Record<Side, string>;

/** How sure the outlook is, as pips out of three and a word, from its share of the most it can say. */
function confidenceOf(confidence: number, max: number) {
  const word = confidenceWord(confidence, max);
  const pips = ({ Firm: 3, Moderate: 2, Weak: 1 } as Record<string, number>)[word] ?? 0;
  return { pips, word };
}

/** Everything about one market's day. With an outlook: the lean, each signal behind it on a row
 *  that leads to its tab, the factors and their weights, and the next event as a ticket into the
 *  calendar. Without one: the
 *  day's news by hour. */
export function MarketDetail({
  market,
  overview,
  busiest,
  now,
  outlook,
  maxConfidence,
  links,
}: {
  market: MarketPulse;
  overview: NewsOverview;
  busiest: number;
  now: number;
  outlook: MarketOutlook | undefined;
  maxConfidence: number;
  links: MarketLinks;
}) {
  if (!outlook)
    return (
      <NewsDay
        market={market}
        overview={overview}
        busiest={busiest}
        now={now}
        onStories={links.stories}
      />
    );
  const pull = (kind: FactorKind) =>
    outlook.factors.find((factor) => factor.kind === kind)?.direction;
  const { positioning, seasonality, volatility, funding } = outlook;
  const { tally } = market;
  const quiet = tally.articles === 0;
  const futures = positioning?.market;
  const confidence = confidenceOf(outlook.confidence, maxConfidence);
  const newsLean = pull("news") ?? sideOf(tally.net);
  const seasonLean = pull("seasonality");
  const seasonSide = sideOfDirection(seasonLean);
  const seasonKnown = !!seasonality && seasonality.month_samples > 0;
  const positioningPull = positioning
    ? (pull("positioning") ?? CROWDING_SIDE[positioning.crowding])
    : undefined;
  const seasonPull = seasonLean ?? (seasonKnown ? sideOf(seasonality.month_mean_pct) : undefined);
  const volatilityPull = pull("volatility");
  const fundingPull = pull("funding");
  /** A figure from 0 to 100 as a gauge in the color of the way its signal pulls. */
  const gauge = (at: number, direction: ImpactDirection | undefined, centered = false) => (
    <Track look="gauge" at={at} side={sideOfDirection(direction)} centered={centered} />
  );
  return (
    <div className={styles.detail}>
      <section className={styles.verdict} data-direction={outlook.lean} aria-label="Outlook">
        <span className={styles.verdictMark}>
          <Icon icon={DIRECTION_ICONS[outlook.lean]} size={22} />
        </span>
        <span className={styles.verdictText}>
          <span className={styles.verdictLabel}>Outlook</span>
          <span className={styles.verdictWord}>{LEAN_LABELS[outlook.lean]}</span>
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
          detail={quiet ? "No stories" : `${tally.down} down, ${tally.up} up`}
          value={leanSummary(tally)}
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
            quiet
              ? undefined
              : { label: "Read the stories", run: () => links.stories(market.instrument) }
          }
        />
        <Signal
          label="Positioning"
          detail={positioning ? `${ordinal(positioning.percentile)} percentile` : "Not followed"}
          value={positioning ? CROWDING_LABELS[positioning.crowding] : "None"}
          direction={positioningPull}
          visual={positioning ? gauge(positioning.percentile, positioningPull, true) : null}
          action={
            futures
              ? { label: "Open positioning", run: () => links.positioning(futures) }
              : undefined
          }
        />
        <Signal
          label={seasonality ? (MONTH_LONG_NAMES[seasonality.month - 1] ?? "Season") : "Season"}
          detail={
            seasonKnown ? `Up in ${seasonality.month_hit_rate}% of years` : "Too little history"
          }
          value={
            seasonKnown
              ? seasonSide
                ? SEASON_WORDS[seasonSide]
                : formatSignedPercent(seasonality.month_mean_pct)
              : "None"
          }
          direction={seasonPull}
          visual={seasonKnown ? gauge(seasonality.month_hit_rate, seasonPull, true) : null}
          action={{ label: "Open seasonality", run: () => links.seasonality(market.instrument) }}
        />
        <Signal
          label="Volatility"
          detail={volatility ? `${volatility.d30_pct.toFixed(0)}% over 30 days` : "Not worked out"}
          value={volatility ? REGIME_LABELS[volatility.regime] : "None"}
          direction={volatilityPull}
          visual={volatility ? gauge(volatility.percentile, volatilityPull) : null}
        />
        <Signal
          label="Funding"
          detail={funding ? fundingDetail(funding) : "Not read yet"}
          value={funding ? `${formatSignedPercent(funding.latest_apr_pct)} a year` : "None"}
          direction={fundingPull}
          visual={funding ? gauge(funding.percentile, fundingPull, true) : null}
          late={funding?.stale}
          action={{ label: "Open funding", run: () => links.funding(market.instrument) }}
        />
      </ul>

      <details className={styles.factors}>
        <summary>
          Why it{" "}
          {outlook.lean === "up" || outlook.lean === "down" ? "leans this way" : "has no lean"}
          <Icon icon={ArrowDown01Icon} size={14} className={styles.factorsMark} />
        </summary>
        <FactorBreakdown outlook={outlook} maxConfidence={maxConfidence} />
      </details>

      {outlook.next_event ? (
        <EventTicket event={outlook.next_event} onCalendar={links.calendar} />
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
  late,
  action,
}: {
  label: string;
  detail: string;
  value: string;
  direction: ImpactDirection | undefined;
  visual: ReactNode;
  /** Its figures have not moved for longer than they should. */
  late?: boolean;
  action?: { label: string; run: () => void };
}) {
  const body = (
    <>
      <span className={styles.signalName}>
        <span className={styles.signalLabel}>
          {label}
          {late ? (
            <Badge size="sm" tone="danger">
              Out of date
            </Badge>
          ) : null}
        </span>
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
          aria-label={`${label}: ${value}, ${detail.toLowerCase()}${late ? ", out of date" : ""}. ${action.label}`}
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

/** The next scheduled event, as a ticket: its date on a stub, what it is and when, and the time
 *  left. Opening it shows its day in the calendar. */
function EventTicket({
  event,
  onCalendar,
}: {
  event: CalendarEvent;
  onCalendar: (day: Date) => void;
}) {
  const now = useNow();
  const at = new Date(event.at_ms);
  const left = timeLeft(event.at_ms, now);
  return (
    <button
      type="button"
      className={styles.ticket}
      data-kind={event.kind}
      aria-label={`Next: ${eventLabel(event)}, ${weekdayName(at)} at ${eventTime(event)}, in ${left}. Show it in the calendar.`}
      onClick={() => onCalendar(startOfDay(at))}
    >
      <span className={styles.stub} aria-hidden="true">
        <span className={styles.stubMonth}>{MONTH_NAMES[at.getMonth()]}</span>
        <span className={styles.stubDay}>{at.getDate()}</span>
      </span>
      <span className={styles.ticketBody} aria-hidden="true">
        <span className={styles.ticketTitle}>{eventLabel(event)}</span>
        <span className={styles.ticketWhen}>
          {weekdayName(at)} at {eventTime(event)}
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
  onStories,
}: {
  market: MarketPulse;
  overview: NewsOverview;
  busiest: number;
  now: number;
  onStories: (market: InstrumentId) => void;
}) {
  const [hour, setHour] = useState<number | null>(null);
  const line = hour === null ? null : hourLine(overview, market, hour, now);
  const { tally } = market;
  const lean = sideOf(tally.net);
  return (
    <div className={styles.detail}>
      <section className={styles.verdict} data-direction={lean ?? "unclear"} aria-label="News">
        <span className={styles.verdictMark}>
          <Icon icon={DIRECTION_ICONS[lean ?? "mixed"]} size={22} />
        </span>
        <span className={styles.verdictText}>
          <span className={styles.verdictLabel}>{storyCount(tally.articles)}</span>
          <span className={styles.verdictWord}>{leanSummary(tally)}</span>
        </span>
        <span className={styles.conviction}>
          {tally.down} down, {tally.up} up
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
      <Button size="sm" className={styles.read} onClick={() => onStories(market.instrument)}>
        Read the stories
      </Button>
    </div>
  );
}
