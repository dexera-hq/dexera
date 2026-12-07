"use client";

import type { InstrumentId, MarketPulse, NewsOverview, PulseBucket } from "@dexera/api-client";
import { ArrowRight01Icon, NewsIcon } from "@hugeicons/core-free-icons";
import {
  type ComponentProps,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useState,
} from "react";
import { Button } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Icon } from "@/components/icon/icon";
import { SampleCircle } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { formatTime, HOUR_MS } from "@/lib/time";
import styles from "./intelligence.module.css";
import { symbolOf } from "./labels";
import { VirtualGrid } from "./virtual-grid";

const toneOf = (cell: PulseBucket) =>
  cell.articles === 0 ? "empty" : cell.net > 0 ? "up" : cell.net < 0 ? "down" : "even";

/** A column per hour, as tall as its share of the busiest hour; hours still to come are hollow.
 *  `active` lifts one column and dims the rest. */
function Hours({
  buckets,
  busiest,
  overview,
  now,
  active = null,
  onActive,
}: {
  buckets: PulseBucket[];
  busiest: number;
  overview: NewsOverview;
  now: number;
  active?: number | null;
  /** The column under the pointer, or null once it leaves. */
  onActive?: (hour: number | null) => void;
}) {
  const at = (event: PointerEvent<HTMLSpanElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - box.left) / Math.max(1, box.width);
    return Math.min(buckets.length - 1, Math.max(0, Math.floor(share * buckets.length)));
  };
  return (
    <span
      className={styles.hours}
      aria-hidden="true"
      data-scrubbing={active === null ? undefined : ""}
      onPointerMove={onActive ? (event) => onActive(at(event)) : undefined}
      onPointerLeave={onActive ? () => onActive(null) : undefined}
    >
      {buckets.map((cell, index) => (
        <span
          key={index}
          className={styles.hour}
          data-tone={toneOf(cell)}
          data-future={overview.start_ms + index * HOUR_MS > now || undefined}
          data-active={index === active || undefined}
          style={{ "--height": cell.articles / busiest } as CSSProperties}
        />
      ))}
    </span>
  );
}

/** Midnight, 6, noon and 18 under the columns. */
function Axis({ overview }: { overview: NewsOverview }) {
  return (
    <span className={styles.axis} aria-hidden="true">
      {[0, 6, 12, 18].map((hour) => (
        <span key={hour}>{formatTime(overview.start_ms + hour * HOUR_MS)}</span>
      ))}
    </span>
  );
}

/** A tab with nothing to show: the message in the middle of the room below its tools. */
export function PanelEmpty(props: ComponentProps<typeof EmptyState>) {
  return (
    <div className={styles.panelEmpty}>
      <EmptyState {...props} />
    </div>
  );
}

/** A day without a story, on the Markets and Topics tabs. */
export function NoNews() {
  return (
    <PanelEmpty
      icon={<Icon icon={NewsIcon} size={24} />}
      title="No stories on this day"
      description="Pick another day to see what the news said."
    />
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

const leanSummary = (market: MarketPulse) =>
  market.articles === 0
    ? "Quiet"
    : market.up > market.down
      ? "Leans up"
      : market.down > market.up
        ? "Leans down"
        : market.up > 0
          ? "Split"
          : "No clear lean";

const stories = (count: number) => `${count} ${count === 1 ? "story" : "stories"}`;

/** What one hour held, for the line under a card's columns. */
function hourLine(overview: NewsOverview, market: MarketPulse, hour: number, now: number) {
  const start = overview.start_ms + hour * HOUR_MS;
  const time = `${formatTime(start)} to ${formatTime(start + HOUR_MS)}`;
  if (start > now) return { time, text: "Still to come" };
  const cell = market.buckets[hour];
  if (!cell || cell.articles === 0) return { time, text: "No stories" };
  const lean = cell.net > 0 ? "up" : cell.net < 0 ? "down" : undefined;
  return { time, text: `${stories(cell.articles)}${lean ? `, leaning ${lean}` : ""}`, lean };
}

/** One market's day. A market with stories is a button that shows them; one without looks the
 *  same and does nothing. Moving over the columns reads out each hour. */
function MarketCard({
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
  const symbol = symbolOf(market.instrument);
  const quiet = market.articles === 0;
  const line = hour === null ? null : hourLine(overview, market, hour, now);
  const body = (
    <>
      <span className={styles.cardHead}>
        <MarketLogo market={market.instrument} size={24} />
        <span className={styles.cardSymbol}>{symbol}</span>
        <span className={styles.cardCount}>{quiet ? "No stories" : stories(market.articles)}</span>
        {quiet ? null : <Icon icon={ArrowRight01Icon} size={16} className={styles.cardGo} />}
      </span>
      <LeanBar market={market} />
      <span className={styles.cardLean}>
        <span data-direction={market.net > 0 ? "up" : market.net < 0 ? "down" : undefined}>
          {leanSummary(market)}
        </span>
        <span className={styles.cardSplit}>
          <span data-direction={market.up ? "up" : undefined}>{market.up} up</span>
          <span data-direction={market.down ? "down" : undefined}>{market.down} down</span>
        </span>
      </span>
      <Hours
        buckets={market.buckets}
        busiest={busiest}
        overview={overview}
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
        <Axis overview={overview} />
      )}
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
      aria-label={`${symbol}: ${stories(market.articles)}, ${market.up} lean up, ${market.down} lean down. Show these stories.`}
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
  onPick,
  onShowAll,
}: {
  overview: NewsOverview;
  now: number;
  /** Markets to show; none is every one. */
  shown: InstrumentId[];
  hideQuiet: boolean;
  onPick: (market: InstrumentId) => void;
  onShowAll: () => void;
}) {
  const picked = overview.markets.filter(
    (market) => shown.length === 0 || shown.includes(market.instrument),
  );
  const busy = picked
    .filter((market) => market.articles > 0)
    .sort((a, b) => b.articles - a.articles);
  const quiet = hideQuiet ? [] : picked.filter((market) => market.articles === 0);
  const all = overview.markets.some((market) => market.articles > 0);
  if (!all) return <NoNews />;
  if (busy.length + quiet.length === 0)
    return (
      <PanelEmpty
        icon={<Icon icon={NewsIcon} size={24} />}
        title="No news for these markets"
        description="None of the markets shown had a story on this day."
        action={
          <Button type="button" variant="secondary" size="sm" onClick={onShowAll}>
            Show every market
          </Button>
        }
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
      estimate={190}
      render={(market) => (
        <MarketCard
          market={market}
          overview={overview}
          busiest={busiest}
          now={now}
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
          <span className={styles.axis}>
            {["Night", "Morning", "Noon", "Evening"].map((word) => (
              <span key={word}>{word}</span>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}
