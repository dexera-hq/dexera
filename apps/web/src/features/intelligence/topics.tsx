"use client";

import type { NewsCategory, NewsOverview, TopicPulse } from "@dexera/api-client";
import { type CSSProperties, useState } from "react";
import { HOUR_MS } from "@/lib/time";
import { bucketAt, hourName, hourRange, isAhead } from "./day";
import { NewsEmpty, noStories } from "./empty";
import { HourAxis } from "./hour-axis";
import styles from "./intelligence.module.css";
import { CATEGORY_LABELS, storyCount } from "./labels";
import { byStories } from "./rank";

/** Shades of the one hue, from a quiet hour to the busiest. */
const LEVELS = 4;
/** Hours "lately" looks back over. */
const LATELY = 3;

const levelOf = (count: number, busiest: number) =>
  count === 0 ? 0 : Math.max(1, Math.ceil((count / busiest) * LEVELS));

/** The hour a topic was busiest, the first of a tie; null without stories. */
function peakOf(topic: TopicPulse): number | null {
  let peak: number | null = null;
  topic.buckets.forEach((count, hour) => {
    if (count > 0 && (peak === null || count > (topic.buckets[peak] ?? 0))) peak = hour;
  });
  return peak;
}

type Cell = { topic: NewsCategory; hour: number } | null;

/** Stories in each hour across `topics`. */
const totalsOf = (topics: TopicPulse[], hours: number) =>
  Array.from({ length: hours }, (_, hour) =>
    topics.reduce((sum, topic) => sum + (topic.buckets[hour] ?? 0), 0),
  );

/** Four numbers that say what the day was about. */
function Headlines({
  overview,
  busy,
  totals,
  now,
}: {
  overview: NewsOverview;
  busy: TopicPulse[];
  /** Stories in each hour across topics. */
  totals: number[];
  now: number;
}) {
  const hours = totals.length;
  const start = overview.start_ms;
  const busiestHour = totals.reduce(
    (best, count, hour) => (count > (totals[best] ?? 0) ? hour : best),
    0,
  );
  // The last hours that have begun, or the day's last hours once it is over.
  const elapsed = Math.min(hours, Math.max(1, Math.ceil((now - start) / HOUR_MS)));
  const from = Math.max(0, elapsed - LATELY);
  const recent = busy
    .map((topic) => ({
      topic,
      count: topic.buckets.slice(from, elapsed).reduce((sum, count) => sum + count, 0),
    }))
    .sort((a, b) => b.count - a.count)[0];
  const top = busy[0];
  const tiles = [
    {
      label: "Busiest topic",
      value: top ? CATEGORY_LABELS[top.category] : "None",
      context: top ? `${storyCount(top.articles)} on this day` : "",
    },
    {
      label: "Busiest hour",
      value: hourName(start, busiestHour),
      context: `${storyCount(totals[busiestHour] ?? 0)} across topics`,
    },
    {
      label: "Leading lately",
      value: recent && recent.count > 0 ? CATEGORY_LABELS[recent.topic.category] : "Quiet",
      context:
        recent && recent.count > 0
          ? `${storyCount(recent.count)} since ${hourName(start, from)}`
          : `Nothing since ${hourName(start, from)}`,
    },
    {
      label: "Topics in the news",
      value: `${busy.length} of ${overview.topics.length}`,
      context:
        busy.length === overview.topics.length ? "Every topic came up" : "The rest stayed quiet",
    },
  ];
  return (
    <ul className={styles.statTiles}>
      {tiles.map((tile) => (
        <li key={tile.label} className={styles.statTile}>
          <span className={styles.statLabel}>{tile.label}</span>
          <span className={styles.statValue}>{tile.value}</span>
          <span className={styles.statContext}>{tile.context}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The day as a grid: a row per topic, busiest first, a column per hour, each cell shaded by how
 * many stories it held, on one scale. The hour totals sit under the grid. Moving over a cell
 * lights its row and column and reads it out; a row filters the feed by its topic.
 */
export function TopicMap({
  overview,
  now,
  isToday,
  onPick,
}: {
  overview: NewsOverview;
  now: number;
  isToday: boolean;
  onPick: (category: NewsCategory) => void;
}) {
  const [cell, setCell] = useState<Cell>(null);
  const { busy, quiet } = byStories(overview.topics);
  if (busy.length === 0) return <NewsEmpty place="panel" {...noStories(isToday)} />;
  const start = overview.start_ms;
  const hours = overview.topics[0]?.buckets.length ?? 0;
  const busiest = Math.max(1, ...busy.flatMap((topic) => topic.buckets));
  const most = busy[0]?.articles ?? 1;
  const totals = totalsOf(busy, hours);
  const loudest = Math.max(1, ...totals);
  const future = (hour: number) => isAhead(start, hour, now);
  const nowHour = (now - start) / HOUR_MS;
  const showNow = nowHour > 0 && nowHour < hours;

  const readout = (() => {
    if (!cell) return null;
    const time = hourRange(start, cell.hour);
    const count =
      overview.topics.find((topic) => topic.category === cell.topic)?.buckets[cell.hour] ?? 0;
    return {
      topic: CATEGORY_LABELS[cell.topic],
      time,
      text: future(cell.hour) ? "Still to come" : count === 0 ? "No stories" : storyCount(count),
    };
  })();

  const row = (topic: TopicPulse) => {
    const peak = peakOf(topic);
    const label = CATEGORY_LABELS[topic.category];
    const quietRow = topic.articles === 0;
    const content = (
      <>
        <span className={styles.mapName}>
          <span>{label}</span>
          <span className={styles.mapCount}>{topic.articles}</span>
        </span>
        <span
          className={styles.mapCells}
          aria-hidden="true"
          onPointerMove={
            quietRow
              ? undefined
              : (event) => {
                  const box = event.currentTarget.getBoundingClientRect();
                  const hour = bucketAt(event.clientX, box.left, box.width, hours);
                  setCell({ topic: topic.category, hour });
                }
          }
          onPointerLeave={quietRow ? undefined : () => setCell(null)}
        >
          {topic.buckets.map((count, hour) => (
            <span
              key={hour}
              className={styles.mapCell}
              data-level={levelOf(count, busiest)}
              data-future={future(hour) || undefined}
              data-column={cell?.hour === hour || undefined}
              data-active={(cell?.hour === hour && cell.topic === topic.category) || undefined}
            />
          ))}
        </span>
        <span className={styles.mapShare} aria-hidden="true">
          <span style={{ inlineSize: `${(topic.articles / most) * 100}%` }} />
        </span>
      </>
    );
    if (quietRow)
      return (
        <div className={styles.mapRow} data-quiet="">
          {content}
        </div>
      );
    return (
      <button
        type="button"
        className={styles.mapRow}
        data-lit={cell?.topic === topic.category || undefined}
        aria-label={`${label}: ${storyCount(topic.articles)}${
          peak === null ? "" : `, busiest at ${hourName(start, peak)}`
        }. Show these stories.`}
        onClick={() => onPick(topic.category)}
      >
        {content}
      </button>
    );
  };

  return (
    <div className={styles.pulse}>
      <Headlines overview={overview} busy={busy} totals={totals} now={now} />
      <div
        className={styles.map}
        data-scrubbing={cell ? "" : undefined}
        data-now={showNow ? "" : undefined}
        style={{ "--now": showNow ? nowHour / hours : -1 } as CSSProperties}
      >
        <div className={styles.mapHead} aria-hidden="true">
          {readout ? (
            <span className={styles.mapReadout}>
              <span className={styles.mapReadoutTopic}>{readout.topic}</span>
              <span>{readout.time}</span>
              <span>{readout.text}</span>
            </span>
          ) : (
            <span className={styles.mapHint}>Darker squares mean more stories.</span>
          )}
          <span className={styles.mapLegend}>
            Fewer
            {Array.from({ length: LEVELS }, (_, index) => (
              <span key={index} className={styles.mapCell} data-level={index + 1} />
            ))}
            More
          </span>
        </div>
        <ul className={styles.mapRows}>
          {[...busy, ...quiet].map((topic) => (
            <li key={topic.category}>{row(topic)}</li>
          ))}
        </ul>
        <div className={styles.mapFoot} aria-hidden="true">
          <span className={styles.mapFootLabel}>All topics</span>
          <span className={styles.mapTotals}>
            {totals.map((count, hour) => (
              <span
                key={hour}
                data-future={future(hour) || undefined}
                data-column={cell?.hour === hour || undefined}
                style={{ "--height": count / loudest } as CSSProperties}
              />
            ))}
          </span>
          <HourAxis start={start} />
          {showNow ? <span className={styles.mapNow}>Now</span> : null}
        </div>
      </div>
    </div>
  );
}

const SAMPLE_HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const SAMPLE_TOPICS = Object.keys(CATEGORY_LABELS);

/** Fixed filler with the map's layout: a row for every topic, as the map has. */
export function TopicMapSample() {
  return (
    <div className={styles.pulse}>
      <ul className={styles.statTiles}>
        {Array.from({ length: 4 }, (_, tile) => (
          <li key={tile} className={styles.statTile}>
            <span className={styles.statLabel}>Label</span>
            <span className={styles.statValue}>Value</span>
            <span className={styles.statContext}>Context line</span>
          </li>
        ))}
      </ul>
      <div className={styles.map}>
        <div className={styles.mapHead}>
          <span className={styles.mapHint}>A short hint about the squares</span>
          <span className={styles.mapLegend}>Fewer and more</span>
        </div>
        <ul className={styles.mapRows}>
          {SAMPLE_TOPICS.map((topic) => (
            <li key={topic}>
              <span className={styles.mapRow}>
                <span className={styles.mapName}>
                  <span>Topic name</span>
                  <span className={styles.mapCount}>Some</span>
                </span>
                <span className={styles.mapCells}>
                  {SAMPLE_HOURS.map((hour) => (
                    <span key={hour} className={styles.mapCell} />
                  ))}
                </span>
                <span className={styles.mapShare} />
              </span>
            </li>
          ))}
        </ul>
        <div className={styles.mapFoot}>
          <span className={styles.mapFootLabel}>All topics</span>
          <span className={styles.mapTotals} skullet-block="" />
          <HourAxis sample />
        </div>
      </div>
    </div>
  );
}
