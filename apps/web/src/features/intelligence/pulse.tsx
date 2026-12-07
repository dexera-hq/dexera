"use client";

import type {
  InstrumentId,
  MarketPulse,
  NewsCategory,
  NewsOverview,
  PulseBucket,
} from "@dexera/api-client";
import { NewsIcon } from "@hugeicons/core-free-icons";
import type { CSSProperties, ReactNode } from "react";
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

/** A column per hour, as tall as its share of the busiest hour; hours still to come are hollow. */
function Hours({
  buckets,
  busiest,
  tone,
  overview,
  now,
}: {
  buckets: PulseBucket[];
  busiest: number;
  tone: Tone;
  overview: NewsOverview;
  now: number;
}) {
  return (
    <span className={styles.hours} aria-hidden="true">
      {buckets.map((cell, index) => (
        <span
          key={index}
          className={styles.hour}
          data-tone={toneOf(cell, tone)}
          data-future={overview.start_ms + index * HOUR_MS > now || undefined}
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

/** How the day's stories split between up, down and neither. */
function LeanBar({ market }: { market: MarketPulse }) {
  const share = (count: number) => `${(count / market.articles) * 100}%`;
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
  market.up > market.down
    ? "Leans up"
    : market.down > market.up
      ? "Leans down"
      : market.up > 0
        ? "Split"
        : "No clear lean";

/** A card per market the day's news touched, busiest first; the rest are listed as quiet. */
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
    <div className={styles.pulse}>
      <ul className={styles.marketCards}>
        {busy.map((market) => {
          const symbol = symbolOf(market.instrument);
          return (
            <li key={market.instrument}>
              <button
                type="button"
                className={styles.marketCard}
                aria-label={`${symbol}: ${market.articles} stories, ${market.up} lean up, ${market.down} lean down. Show these stories.`}
                onClick={() => onPick(market.instrument)}
              >
                <span className={styles.cardHead}>
                  <MarketLogo market={market.instrument} size={24} />
                  <span className={styles.cardSymbol}>{symbol}</span>
                  <span className={styles.cardCount}>
                    {market.articles} {market.articles === 1 ? "story" : "stories"}
                  </span>
                </span>
                <LeanBar market={market} />
                <span className={styles.cardLean}>
                  <span
                    data-direction={market.net > 0 ? "up" : market.net < 0 ? "down" : undefined}
                  >
                    {leanSummary(market)}
                  </span>
                  <span className={styles.cardSplit}>
                    <span data-direction={market.up ? "up" : undefined}>{market.up} up</span>
                    <span data-direction={market.down ? "down" : undefined}>
                      {market.down} down
                    </span>
                  </span>
                </span>
                <Hours
                  buckets={market.buckets}
                  busiest={busiest}
                  tone="lean"
                  overview={overview}
                  now={now}
                />
                <Axis overview={overview} />
              </button>
            </li>
          );
        })}
      </ul>
      {quiet.length > 0 ? (
        <Quiet>
          <span>No news for</span>
          <span className={styles.quietMarkets}>
            {quiet.map((market) => (
              <span key={market.instrument} className={styles.quietMarket}>
                <MarketLogo market={market.instrument} size={20} />
                {symbolOf(market.instrument)}
              </span>
            ))}
          </span>
        </Quiet>
      ) : null}
    </div>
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
