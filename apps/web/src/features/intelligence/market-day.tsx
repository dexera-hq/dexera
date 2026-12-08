"use client";

import type { MarketPulse, NewsOverview, PulseBucket } from "@dexera/api-client";
import type { CSSProperties } from "react";
import { bucketAt, hourRange, isAhead } from "./day";
import styles from "./intelligence.module.css";
import { DIRECTION_LABELS, leanOf, storyCount } from "./labels";

const toneOf = (cell: PulseBucket) =>
  cell.articles === 0 ? "empty" : (leanOf(cell.net) ?? "even");

/** A column per hour, as tall as its share of the busiest hour; hours still to come are hollow.
 *  `active` lifts one column and dims the rest. */
export function Hours({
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
export function LeanBar({ market }: { market: MarketPulse }) {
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
export function leanSummary(market: MarketPulse) {
  if (market.articles === 0) return "Quiet";
  const lean = leanOf(market.net);
  if (lean) return DIRECTION_LABELS[lean];
  return market.up > 0 ? "Split" : "No clear lean";
}

/** What one hour held, for the line under a card's columns. */
export function hourLine(overview: NewsOverview, market: MarketPulse, hour: number, now: number) {
  const time = hourRange(overview.start_ms, hour);
  if (isAhead(overview.start_ms, hour, now)) return { time, text: "Still to come" };
  const cell = market.buckets[hour];
  if (!cell || cell.articles === 0) return { time, text: "No stories" };
  const lean = leanOf(cell.net);
  return { time, text: `${storyCount(cell.articles)}${lean ? `, leaning ${lean}` : ""}`, lean };
}
