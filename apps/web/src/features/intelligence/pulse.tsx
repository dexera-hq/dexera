"use client";

import type { InstrumentId, NewsCategory, NewsOverview, PulseBucket } from "@dexera/api-client";
import type { CSSProperties, ReactNode } from "react";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { formatTime } from "@/lib/time";
import styles from "./intelligence.module.css";
import { CATEGORY_LABELS, symbolOf } from "./labels";

const dayAxis = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric" });

/** Times along the bottom: the start, the middle and the end of the window. */
function Axis({ overview }: { overview: NewsOverview }) {
  const format = (ms: number) => (overview.window === "day" ? formatTime(ms) : dayAxis.format(ms));
  const middle = overview.start_ms + (overview.end_ms - overview.start_ms) / 2;
  return (
    <div className={styles.axis} aria-hidden="true">
      <span>{format(overview.start_ms)}</span>
      <span>{format(middle)}</span>
      <span>Now</span>
    </div>
  );
}

type Row = {
  key: string;
  label: ReactNode;
  /** What a screen reader hears for the row. */
  summary: string;
  buckets: PulseBucket[];
  totals: ReactNode;
};

/** A row per market or topic, a cell per hour (or six), shaded by how much was said. */
function Grid({
  overview,
  rows,
  tone,
  heading,
  onPick,
}: {
  overview: NewsOverview;
  rows: Row[];
  tone: "lean" | "volume";
  heading: [string, ReactNode];
  onPick: (key: string) => void;
}) {
  const busiest = Math.max(1, ...rows.flatMap((row) => row.buckets.map((cell) => cell.articles)));
  const columns = rows[0]?.buckets.length ?? 0;
  return (
    <div className={styles.grid} style={{ "--columns": columns } as CSSProperties}>
      <div className={styles.gridHead} aria-hidden="true">
        <span>{heading[0]}</span>
        <span />
        <span className={styles.gridTotals}>{heading[1]}</span>
      </div>
      <ul className={styles.gridRows}>
        {rows.map((row) => (
          <li key={row.key}>
            <button
              type="button"
              className={styles.gridRow}
              aria-label={`${row.summary}. Show these stories.`}
              onClick={() => onPick(row.key)}
            >
              <span className={styles.gridLabel}>{row.label}</span>
              <span className={styles.cells} aria-hidden="true">
                {row.buckets.map((cell, index) => (
                  <span
                    key={index}
                    className={styles.cell}
                    data-tone={
                      cell.articles === 0
                        ? "empty"
                        : tone === "volume"
                          ? "volume"
                          : cell.net > 0
                            ? "up"
                            : cell.net < 0
                              ? "down"
                              : "even"
                    }
                    style={{ "--heat": cell.articles / busiest } as CSSProperties}
                  />
                ))}
              </span>
              <span className={styles.gridTotals}>{row.totals}</span>
            </button>
          </li>
        ))}
      </ul>
      <Axis overview={overview} />
    </div>
  );
}

/** Each tracked market: how many stories touched it and which way they leaned, over time. */
export function MarketPulse({
  overview,
  onPick,
}: {
  overview: NewsOverview;
  onPick: (market: InstrumentId) => void;
}) {
  const markets = [...overview.markets].sort((a, b) => b.articles - a.articles);
  return (
    <Grid
      overview={overview}
      tone="lean"
      heading={[
        "Market",
        <>
          <span>All</span>
          <span>Up</span>
          <span>Down</span>
        </>,
      ]}
      onPick={(key) => onPick(key as InstrumentId)}
      rows={markets.map((market) => ({
        key: market.instrument,
        label: (
          <>
            <MarketLogo market={market.instrument} size={20} />
            {symbolOf(market.instrument)}
          </>
        ),
        summary: `${symbolOf(market.instrument)}: ${market.articles} stories, ${market.up} lean up, ${market.down} lean down`,
        buckets: market.buckets,
        totals: (
          <>
            <span>{market.articles}</span>
            <span data-direction={market.up ? "up" : undefined}>{market.up}</span>
            <span data-direction={market.down ? "down" : undefined}>{market.down}</span>
          </>
        ),
      }))}
    />
  );
}

/** Each category: how much was written about it, over time. */
export function TopicPulse({
  overview,
  onPick,
}: {
  overview: NewsOverview;
  onPick: (category: NewsCategory) => void;
}) {
  const topics = [...overview.topics].sort((a, b) => b.articles - a.articles);
  return (
    <Grid
      overview={overview}
      tone="volume"
      heading={["Topic", <span key="all">Stories</span>]}
      onPick={(key) => onPick(key as NewsCategory)}
      rows={topics.map((topic) => ({
        key: topic.category,
        label: CATEGORY_LABELS[topic.category],
        summary: `${CATEGORY_LABELS[topic.category]}: ${topic.articles} stories`,
        buckets: topic.buckets.map((articles) => ({ articles, net: 0 })),
        totals: <span>{topic.articles}</span>,
      }))}
    />
  );
}

/** Fixed filler with the grid's layout. */
export function PulseSample({ rows }: { rows: number }) {
  return (
    <div className={styles.grid} style={{ "--columns": 24 } as CSSProperties}>
      <ul className={styles.gridRows}>
        {Array.from({ length: rows }, (_, row) => (
          <li key={row} className={styles.gridRow}>
            <span className={styles.gridLabel}>Label</span>
            <span className={styles.cells}>
              {Array.from({ length: 24 }, (_, cell) => (
                <span key={cell} className={styles.cell} />
              ))}
            </span>
            <span className={styles.gridTotals}>00</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
