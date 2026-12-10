"use client";

/** Small charts the context tabs and a market's detail share: a dot on a track, a net line and a
 *  row of period bars. Each is drawn with SVG or CSS on the page's tokens and read out in words
 *  beside it. */
import { type ReactNode, useState } from "react";
import { clamp } from "@/lib/scale";
import styles from "./context.module.css";
import { CROWDED } from "./context-model";
import { type Side, sideOf } from "./labels";

/** How a track is drawn: `percentile` with its crowded ends tinted and its middle marked, `gauge`
 *  thin and filled up to the dot (from the middle when `centered`), `range` from the low's color
 *  to the high's with a line at the value. */
export type TrackLook = "percentile" | "gauge" | "range";

/** Where a figure sits from 0 to 100, as a mark on a track in the color of `side`. With a
 *  `label` it is a picture read out by that label; without one it is decoration beside words. */
export function Track({
  at,
  look,
  side,
  centered = false,
  label,
}: {
  at: number;
  look: TrackLook;
  side?: Side | undefined;
  centered?: boolean;
  label?: string;
}) {
  return (
    <span
      className={styles.track}
      data-look={look}
      data-side={side}
      data-centered={centered || undefined}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ "--at": `${clamp(at, 0, 100)}%`, "--edge": `${100 - CROWDED}%` }}
    >
      {look === "percentile" ? (
        <>
          <span className={styles.trackEdge} data-end="low" />
          <span className={styles.trackEdge} data-end="high" />
        </>
      ) : null}
      {look === "percentile" || centered ? <span className={styles.trackMid} /> : null}
      {look === "gauge" ? <span className={styles.trackFill} /> : null}
      <span className={styles.trackMark} />
    </span>
  );
}

/** A track's filler for a skeleton, at the real one's height. */
export function TrackSample({ look }: { look: TrackLook }) {
  return <span className={styles.track} data-look={look} skullet-block="" />;
}

/** A line of signed values around zero, oldest first, for a row. */
export function NetLine({ values, label }: { values: number[]; label: string }) {
  const width = 120;
  const height = 32;
  if (values.length < 2) return <span className={styles.netLine} aria-hidden="true" />;
  const most = Math.max(1, ...values.map(Math.abs));
  const x = (index: number) => (index / (values.length - 1)) * width;
  const y = (value: number) => height / 2 - (value / most) * (height / 2 - 2);
  const path = values.map((value, index) => `${index ? "L" : "M"}${x(index)},${y(value)}`).join("");
  const last = values[values.length - 1]!;
  return (
    <svg
      className={styles.netLine}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      <line className={styles.netZero} x1={0} x2={width} y1={height / 2} y2={height / 2} />
      <path className={styles.netPath} d={path} data-side={sideOf(last)} />
    </svg>
  );
}

export type Bar = {
  key: string;
  /** Under the bar. */
  label: string;
  value: number;
  /** The bar picked out, such as this month. */
  current?: boolean;
  /** What the readout says while the bar is under the pointer or focused. */
  readout: ReactNode;
  /** Read out for assistive technology. */
  description: string;
};

/** Signed bars above and below a zero line, the largest filling its half. Pointing at one, or
 *  focusing it, reads it out under the bars; otherwise the picked bar is read out. */
export function SignedBars({
  bars,
  label,
  idle,
  dense = false,
}: {
  bars: Bar[];
  label: string;
  /** The readout with nothing pointed at. */
  idle: ReactNode;
  /** Many thin bars, such as the hours of a day: labels every few. */
  dense?: boolean;
}) {
  const [active, setActive] = useState<number | null>(null);
  const most = Math.max(0.0001, ...bars.map((bar) => Math.abs(bar.value)));
  const shown = active === null ? null : bars[active];
  return (
    <figure className={styles.bars} data-dense={dense || undefined}>
      <ul className={styles.barList} aria-label={label} onPointerLeave={() => setActive(null)}>
        {bars.map((bar, index) => (
          <li
            key={bar.key}
            className={styles.barItem}
            data-current={bar.current || undefined}
            data-active={index === active || undefined}
            // Focus reads each bar out, so a keyboard reaches what the pointer does.
            tabIndex={0}
            aria-label={bar.description}
            onPointerEnter={() => setActive(index)}
            onFocus={() => setActive(index)}
            onBlur={() => setActive(null)}
          >
            <span className={styles.barTrack}>
              <span
                className={styles.bar}
                data-side={sideOf(bar.value)}
                style={{ "--size": Math.abs(bar.value) / most }}
              />
            </span>
            <span className={styles.barLabel} aria-hidden="true">
              {bar.label}
            </span>
          </li>
        ))}
      </ul>
      <figcaption className={styles.barReadout} aria-hidden="true">
        {shown ? shown.readout : idle}
      </figcaption>
    </figure>
  );
}

/** The typical year week by week, this year so far over it, and a line at this week. Pointing at
 *  a week reads both out under the chart. */
export function YearPath({
  typical,
  year,
  week,
  label,
  weekName,
  format,
}: {
  /** Cumulative percent from the year's start, one per week; undefined where no year was read. */
  typical: (number | undefined)[];
  /** This year so far, cumulative, from its first week. */
  year: number[];
  /** The week marked, 0 first. */
  week: number;
  label: string;
  weekName: (week: number) => string;
  format: (value: number) => string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const width = 720;
  const height = 220;
  const pad = 8;
  const weeks = Math.max(typical.length, 2);
  const values = [0, ...year, ...typical.filter((value) => value !== undefined)];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = Math.max(1, high - low);
  const x = (index: number) => (index / (weeks - 1)) * width;
  const y = (value: number) => pad + ((high - value) / span) * (height - pad * 2);
  const line = (points: (number | undefined)[]) => {
    let path = "";
    let open = false;
    points.forEach((value, index) => {
      if (value === undefined) {
        open = false;
        return;
      }
      path += `${open ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
      open = true;
    });
    return path;
  };
  const typicalPath = line(typical);
  const firstTypical = typical.findIndex((value) => value !== undefined);
  const lastTypical = typical.length - 1 - [...typical].reverse().findIndex((v) => v !== undefined);
  const area =
    firstTypical >= 0 ? `${typicalPath}L${x(lastTypical)},${y(0)}L${x(firstTypical)},${y(0)}Z` : "";
  const shown = active ?? Math.min(week, weeks - 1);
  const ticks = [low, 0, high].filter((value, index, all) => all.indexOf(value) === index);
  return (
    <figure className={styles.year}>
      <div className={styles.yearPlot}>
        <svg
          className={styles.yearSvg}
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={label}
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            const at = Math.round(((event.clientX - box.left) / box.width) * (weeks - 1));
            setActive(clamp(at, 0, weeks - 1));
          }}
          onPointerLeave={() => setActive(null)}
        >
          <line className={styles.yearZero} x1={0} x2={width} y1={y(0)} y2={y(0)} />
          <path className={styles.yearArea} d={area} />
          <path className={styles.yearTypical} d={typicalPath} />
          <path className={styles.yearNow} d={line(year)} />
          <line className={styles.yearWeek} x1={x(week)} x2={x(week)} y1={0} y2={height} />
          {active !== null ? (
            <line className={styles.yearCursor} x1={x(active)} x2={x(active)} y1={0} y2={height} />
          ) : null}
        </svg>
        <span className={styles.yearTicks} aria-hidden="true">
          {ticks.map((value) => (
            <span key={value} style={{ top: `${(y(value) / height) * 100}%` }}>
              {format(value)}
            </span>
          ))}
        </span>
      </div>
      <figcaption className={styles.barReadout}>
        <span>{weekName(shown)}</span>
        <span className={styles.key} data-series="typical">
          Typical {typical[shown] === undefined ? "not read" : format(typical[shown]!)}
        </span>
        {year[shown] !== undefined ? (
          <span className={styles.key} data-series="year">
            This year {format(year[shown]!)}
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}

/** Words for an empty chart's axis and tip in a skeleton, which shows no digits. */
export const CHART_SAMPLE_TEXT = { formatTick: () => "Level", formatValue: () => "Value" };
