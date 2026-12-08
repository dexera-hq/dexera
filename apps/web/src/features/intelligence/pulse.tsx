"use client";

import type {
  InstrumentId,
  MarketOutlook,
  MarketPulse,
  NewsOverview,
  PulseBucket,
} from "@dexera/api-client";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { type CSSProperties, useState } from "react";
import { Icon } from "@/components/icon/icon";
import { SampleCircle } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { bucketAt, hourRange, isAhead } from "./day";
import { NewsEmpty, noStories } from "./empty";
import { HourAxis } from "./hour-axis";
import styles from "./intelligence.module.css";
import { DIRECTION_LABELS, leanOf, storyCount, symbolOf } from "./labels";
import { OutlookStrip } from "./outlook";
import { byStories } from "./rank";
import { VirtualGrid } from "./virtual-grid";

const toneOf = (cell: PulseBucket) =>
  cell.articles === 0 ? "empty" : (leanOf(cell.net) ?? "even");

/** A column per hour, as tall as its share of the busiest hour; hours still to come are hollow.
 *  `active` lifts one column and dims the rest. */
function Hours({
  buckets,
  busiest,
  start,
  now,
  active = null,
  onActive,
}: {
  buckets: PulseBucket[];
  busiest: number;
  /** When the day begins. */
  start: number;
  now: number;
  active?: number | null;
  /** The column under the pointer, or null once it leaves. */
  onActive?: (hour: number | null) => void;
}) {
  return (
    <span
      className={styles.hours}
      aria-hidden="true"
      data-scrubbing={active === null ? undefined : ""}
      onPointerMove={
        onActive
          ? (event) => {
              const box = event.currentTarget.getBoundingClientRect();
              onActive(bucketAt(event.clientX, box.left, box.width, buckets.length));
            }
          : undefined
      }
      onPointerLeave={onActive ? () => onActive(null) : undefined}
    >
      {buckets.map((cell, index) => (
        <span
          key={index}
          className={styles.hour}
          data-tone={toneOf(cell)}
          data-future={isAhead(start, index, now) || undefined}
          data-active={index === active || undefined}
          style={{ "--height": cell.articles / busiest } as CSSProperties}
        />
      ))}
    </span>
  );
}

/** How the day's stories split between up, down and neither; an empty track when there are none. */
function LeanBar({ market }: { market: MarketPulse }) {
  const share = (count: number) => `${(count / Math.max(1, market.articles)) * 100}%`;
  return (
    <span className={styles.leanBar} aria-hidden="true">
      {(
        [
          ["up", market.up],
          ["even", market.mixed],
          ["down", market.down],
        ] as const
      )
        .filter(([, count]) => count > 0)
        .map(([direction, count]) => (
          <span key={direction} data-direction={direction} style={{ width: share(count) }} />
        ))}
    </span>
  );
}

/** The card's verdict, from the same strength-weighted balance that colors it. */
function leanSummary(market: MarketPulse) {
  if (market.articles === 0) return "Quiet";
  const lean = leanOf(market.net);
  if (lean) return DIRECTION_LABELS[lean];
  return market.up > 0 ? "Split" : "No clear lean";
}

/** What one hour held, for the line under a card's columns. */
function hourLine(overview: NewsOverview, market: MarketPulse, hour: number, now: number) {
  const time = hourRange(overview.start_ms, hour);
  if (isAhead(overview.start_ms, hour, now)) return { time, text: "Still to come" };
  const cell = market.buckets[hour];
  if (!cell || cell.articles === 0) return { time, text: "No stories" };
  const lean = leanOf(cell.net);
  return { time, text: `${storyCount(cell.articles)}${lean ? `, leaning ${lean}` : ""}`, lean };
}

/** One market's day. A market with stories is a button that shows them; one without looks the
 *  same and does nothing. Moving over the columns reads out each hour. */
function MarketCard({
  market,
  overview,
  busiest,
  now,
  outlook,
  maxConfidence,
  onPick,
}: {
  market: MarketPulse;
  overview: NewsOverview;
  busiest: number;
  now: number;
  outlook: MarketOutlook | undefined;
  maxConfidence: number;
  onPick: (market: InstrumentId) => void;
}) {
  const [hour, setHour] = useState<number | null>(null);
  const symbol = symbolOf(market.instrument);
  const quiet = market.articles === 0;
  const line = hour === null ? null : hourLine(overview, market, hour, now);
  const body = (
    <>
      <span className={styles.cardHead}>
        <MarketLogo market={market.instrument} size={24} />
        <span className={styles.cardSymbol}>{symbol}</span>
        <span className={styles.cardCount}>
          {quiet ? "No stories" : storyCount(market.articles)}
        </span>
        {quiet ? null : <Icon icon={ArrowRight01Icon} size={16} className={styles.cardGo} />}
      </span>
      <LeanBar market={market} />
      <span className={styles.cardLean}>
        <span data-direction={leanOf(market.net)}>{leanSummary(market)}</span>
        <span className={styles.cardSplit}>
          <span data-direction={market.up ? "up" : undefined}>{market.up} up</span>
          <span data-direction={market.down ? "down" : undefined}>{market.down} down</span>
        </span>
      </span>
      <Hours
        buckets={market.buckets}
        busiest={busiest}
        start={overview.start_ms}
        now={now}
        active={hour}
        onActive={quiet ? undefined : setHour}
      />
      {line ? (
        <span className={styles.readout} aria-hidden="true">
          <span>{line.time}</span>
          <span data-direction={line.lean}>{line.text}</span>
        </span>
      ) : (
        <HourAxis start={overview.start_ms} />
      )}
      {outlook ? <OutlookStrip outlook={outlook} maxConfidence={maxConfidence} now={now} /> : null}
    </>
  );
  if (quiet)
    return (
      <div className={styles.marketCard} data-quiet="">
        {body}
      </div>
    );
  return (
    <button
      type="button"
      className={styles.marketCard}
      aria-label={`${symbol}: ${storyCount(market.articles)}, ${market.up} lean up, ${market.down} lean down. Show these stories.`}
      onClick={() => onPick(market.instrument)}
    >
      {body}
    </button>
  );
}

/** A card per tracked market, or per chosen one: those the day's news touched first, busiest
 *  first, then the quiet ones in the same shape unless they are hidden. Only the cards near the
 *  view are drawn. */
export function MarketPulses({
  overview,
  now,
  shown,
  hideQuiet,
  isToday,
  outlooks,
  maxConfidence,
  onPick,
  onShowAll,
}: {
  overview: NewsOverview;
  now: number;
  isToday: boolean;
  /** Today's outlook by market: none for another day, or while it is unavailable. */
  outlooks: ReadonlyMap<InstrumentId, MarketOutlook>;
  maxConfidence: number;
  /** Markets to show; none is every one. */
  shown: InstrumentId[];
  hideQuiet: boolean;
  onPick: (market: InstrumentId) => void;
  onShowAll: () => void;
}) {
  const picked = overview.markets.filter(
    (market) => shown.length === 0 || shown.includes(market.instrument),
  );
  const ranked = byStories(picked);
  const busy = ranked.busy;
  const quiet = hideQuiet ? [] : ranked.quiet;
  const all = overview.markets.some((market) => market.articles > 0);
  // Without stories the cards still carry today's outlook.
  if (!all && outlooks.size === 0) return <NewsEmpty place="panel" {...noStories(isToday)} />;
  if (busy.length + quiet.length === 0)
    return (
      <NewsEmpty
        place="panel"
        title="No news for these markets"
        description="None of the markets shown had a story on this day."
        action={{ label: "Show every market", onClick: onShowAll }}
      />
    );
  const busiest = Math.max(
    1,
    ...overview.markets.flatMap((market) => market.buckets.map((cell) => cell.articles)),
  );
  return (
    <VirtualGrid
      className={styles.marketCards}
      items={[...busy, ...quiet]}
      keyOf={(market) => market.instrument}
      min={280}
      estimate={outlooks.size ? 330 : 190}
      render={(market) => (
        <MarketCard
          market={market}
          overview={overview}
          busiest={busiest}
          now={now}
          outlook={outlooks.get(market.instrument)}
          maxConfidence={maxConfidence}
          onPick={onPick}
        />
      )}
    />
  );
}

/** Fixed filler with the cards' layout. */
export function MarketSample() {
  return (
    <ul className={styles.marketCards}>
      {Array.from({ length: 6 }, (_, card) => (
        <li key={card} className={styles.marketCard}>
          <span className={styles.cardHead}>
            <SampleCircle size={24} />
            <span className={styles.cardSymbol}>Market</span>
            <span className={styles.cardCount}>Some stories</span>
          </span>
          <span className={styles.leanBar} />
          <span className={styles.cardLean}>
            <span>Leans</span>
            <span className={styles.cardSplit}>
              <span>Some up</span>
              <span>Some down</span>
            </span>
          </span>
          <span className={styles.hours} skullet-block="" />
          <HourAxis sample />
        </li>
      ))}
    </ul>
  );
}
