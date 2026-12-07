"use client";

import type {
  InstrumentId,
  MarketPulse,
  NewsCategory,
  NewsOverview,
  PulseBucket,
} from "@dexera/api-client";
import { ArrowRight01Icon, NewsIcon } from "@hugeicons/core-free-icons";
import { type CSSProperties, type PointerEvent, type ReactNode, useState } from "react";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Icon } from "@/components/icon/icon";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { formatTime, HOUR_MS } from "@/lib/time";
import styles from "./intelligence.module.css";
import { CATEGORY_LABELS, symbolOf } from "./labels";

type Tone = "lean" | "volume";

const toneOf = (cell: PulseBucket, tone: Tone) =>
  cell.articles === 0
    ? "empty"
    : tone === "volume"
      ? "volume"
      : cell.net > 0
        ? "up"
        : cell.net < 0
          ? "down"
          : "even";

/** A column per hour, as tall as its share of the busiest hour; hours still to come are hollow.
 *  `active` lifts one column and dims the rest. */
function Hours({
  buckets,
  busiest,
  tone,
  overview,
  now,
  active = null,
  onActive,
}: {
  buckets: PulseBucket[];
  busiest: number;
  tone: Tone;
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
          data-tone={toneOf(cell, tone)}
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

function Quiet({ children }: { children: ReactNode }) {
  return <div className={styles.quietRow}>{children}</div>;
}

function NoNews() {
  return (
    <EmptyState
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
        tone="lean"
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

/** A card per tracked market: those the day's news touched first, busiest first, then the quiet
 *  ones in the same shape. */
export function MarketPulses({
  overview,
  now,
  onPick,
}: {
  overview: NewsOverview;
  now: number;
  onPick: (market: InstrumentId) => void;
}) {
  const busy = overview.markets
    .filter((market) => market.articles > 0)
    .sort((a, b) => b.articles - a.articles);
  const quiet = overview.markets.filter((market) => market.articles === 0);
  if (busy.length === 0) return <NoNews />;
  const busiest = Math.max(
    1,
    ...busy.flatMap((market) => market.buckets.map((cell) => cell.articles)),
  );
  return (
    <ul className={styles.marketCards}>
      {[...busy, ...quiet].map((market) => (
        <li key={market.instrument}>
          <MarketCard
            market={market}
            overview={overview}
            busiest={busiest}
            now={now}
            onPick={onPick}
          />
        </li>
      ))}
    </ul>
  );
}

/** Each topic's stories by the hour, busiest first, on one scale so they compare. */
export function TopicPulses({
  overview,
  now,
  onPick,
}: {
  overview: NewsOverview;
  now: number;
  onPick: (category: NewsCategory) => void;
}) {
  const busy = overview.topics
    .filter((topic) => topic.articles > 0)
    .sort((a, b) => b.articles - a.articles);
  const quiet = overview.topics.filter((topic) => topic.articles === 0);
  if (busy.length === 0) return <NoNews />;
  const busiest = Math.max(1, ...busy.flatMap((topic) => topic.buckets));
  const most = busy[0]?.articles ?? 1;
  return (
    <div className={styles.pulse}>
      <div className={styles.topics}>
        <ul className={styles.topicRows}>
          {busy.map((topic) => (
            <li key={topic.category}>
              <button
                type="button"
                className={styles.topicRow}
                aria-label={`${CATEGORY_LABELS[topic.category]}: ${topic.articles} stories. Show these stories.`}
                onClick={() => onPick(topic.category)}
              >
                <span className={styles.topicName}>
                  {CATEGORY_LABELS[topic.category]}
                  <span className={styles.topicCount}>{topic.articles}</span>
                </span>
                <span className={styles.topicShare} aria-hidden="true">
                  <span style={{ width: `${(topic.articles / most) * 100}%` }} />
                </span>
                <Hours
                  buckets={topic.buckets.map((articles) => ({ articles, net: 0 }))}
                  busiest={busiest}
                  tone="volume"
                  overview={overview}
                  now={now}
                />
              </button>
            </li>
          ))}
        </ul>
        <div className={styles.topicAxis}>
          <Axis overview={overview} />
        </div>
      </div>
      {quiet.length > 0 ? (
        <Quiet>
          <span>Quiet</span>
          <span className={styles.quietMarkets}>
            {quiet.map((topic) => CATEGORY_LABELS[topic.category]).join(", ")}
          </span>
        </Quiet>
      ) : null}
    </div>
  );
}

const SAMPLE_HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/** Fixed filler with the cards' layout. */
export function MarketSample() {
  return (
    <ul className={styles.marketCards}>
      {Array.from({ length: 6 }, (_, card) => (
        <li key={card} className={styles.marketCard}>
          <span className={styles.cardHead}>
            <span className={styles.cardSymbol}>Market</span>
            <span className={styles.cardCount}>00 stories</span>
          </span>
          <span className={styles.leanBar} />
          <span className={styles.cardLean}>Leans</span>
          <span className={styles.hours}>
            {SAMPLE_HOURS.map((hour) => (
              <span key={hour} className={styles.hour} />
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Fixed filler with the topic rows' layout. */
export function TopicSample() {
  return (
    <ul className={`${styles.topics} ${styles.topicRows}`}>
      {Array.from({ length: 6 }, (_, row) => (
        <li key={row} className={styles.topicRow}>
          <span className={styles.topicName}>Topic name</span>
          <span className={styles.topicShare} />
          <span className={styles.hours}>
            {SAMPLE_HOURS.map((hour) => (
              <span key={hour} className={styles.hour} />
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}
