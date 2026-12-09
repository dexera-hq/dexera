"use client";

/** The board Positioning and Funding share: a list of markets in titled groups beside one
 *  market's detail, stacked when narrow. Each piece has a sample with the same classes and fixed
 *  filler words, so the skeleton holds the board's size. */
import type { InstrumentId } from "@dexera/api-client";
import type { ReactNode } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { SampleCircle } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import styles from "./context.module.css";
import { TrackSample } from "./context-charts";
import type { Side } from "./labels";
import { StatsSample } from "./stat";

export type BoardGroup = { title: string; rows: readonly { key: string; row: ReactNode }[] };

/** The list beside the detail. */
export function BoardSplit({ list, detail }: { list: ReactNode; detail: ReactNode }) {
  return (
    <div className={styles.split}>
      <div className={styles.list}>{list}</div>
      {detail}
    </div>
  );
}

/** The list's groups, each under its title; an empty group is left out. */
export function BoardList({ groups }: { groups: readonly BoardGroup[] }) {
  return groups.map((group) =>
    group.rows.length === 0 ? null : (
      <section key={group.title} className={styles.listGroup} aria-label={group.title}>
        <h2 className={styles.listTitle}>{group.title}</h2>
        <ul className={styles.rows}>
          {group.rows.map(({ key, row }) => (
            <li key={key}>{row}</li>
          ))}
        </ul>
      </section>
    ),
  );
}

/** A market's logo, or its initial where it has none. */
function BoardLogo({ market, name }: { market: InstrumentId | null | undefined; name: string }) {
  return market ? (
    <MarketLogo market={market} size={20} />
  ) : (
    <span className={styles.rowDot} aria-hidden="true">
      {name.slice(0, 1)}
    </span>
  );
}

/** A market in the list: its name, a track, a figure colored by `side` and a small line. Picking
 *  it shows it in the detail; `label` reads the row out. */
export function BoardRow({
  market,
  name,
  label,
  track,
  figure,
  side,
  spark,
  chosen,
  onPick,
}: {
  market: InstrumentId | null | undefined;
  name: string;
  label: string;
  track: ReactNode;
  figure: string;
  side: Side | undefined;
  spark: ReactNode;
  chosen: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.row}
      aria-pressed={chosen}
      aria-label={label}
      onClick={onPick}
    >
      <span className={styles.rowName}>
        <BoardLogo market={market} name={name} />
        <span className={styles.rowLabel}>{name}</span>
      </span>
      <span className={styles.rowTrack}>{track}</span>
      <span className={styles.rowFigure} data-direction={side}>
        {figure}
      </span>
      <span className={styles.rowSpark}>{spark}</span>
    </button>
  );
}

/** The detail's head: the market's logo and name, then its badges. */
export function DetailHead({
  market,
  title,
  children,
}: {
  market: InstrumentId | null | undefined;
  title: string;
  children: ReactNode;
}) {
  return (
    <header className={styles.detailHead}>
      <div className={styles.detailName}>
        {market ? <MarketLogo market={market} size={28} /> : null}
        <h2 className={styles.detailTitle}>{title}</h2>
        {children}
      </div>
    </header>
  );
}

/** Where a figure sits from one end of its history to the other, its ends named under it. */
export function PercentileScale({
  track,
  ends,
}: {
  track: ReactNode;
  /** The low end's name, then the high end's. */
  ends: readonly [string, string];
}) {
  return (
    <div className={styles.scale}>
      {track}
      <div className={styles.scaleLabels} aria-hidden="true">
        <span>{ends[0]}</span>
        <span>{ends[1]}</span>
      </div>
    </div>
  );
}

/** The board without its figures: `groups` rows under each title, then one market's head, stats,
 *  scale and `chart`. */
export function BoardSample({
  groups,
  figure,
  badge,
  ends,
  chart,
}: {
  groups: readonly { title: string; rows: number }[];
  /** Filler for each row's figure, as wide as a real one. */
  figure: string;
  /** Filler for the detail's badge. */
  badge: string;
  ends: readonly [string, string];
  chart: ReactNode;
}) {
  return (
    <BoardSplit
      list={groups.map((group) => (
        <div key={group.title} className={styles.listGroup}>
          <span className={styles.listTitle}>{group.title}</span>
          <ul className={styles.rows}>
            {Array.from({ length: group.rows }, (_, row) => (
              <li key={row} className={styles.row}>
                <span className={styles.rowName}>
                  <SampleCircle size={20} />
                  <span className={styles.rowLabel}>Market</span>
                </span>
                <span className={styles.rowTrack}>
                  <TrackSample look="percentile" />
                </span>
                <span className={styles.rowFigure}>{figure}</span>
                <span className={styles.rowSpark} skullet-block="" />
              </li>
            ))}
          </ul>
        </div>
      ))}
      detail={
        <div className={styles.detail}>
          <div className={styles.detailHead}>
            <div className={styles.detailName}>
              <SampleCircle size={28} />
              <span className={styles.detailTitle}>Market</span>
              <Badge>{badge}</Badge>
            </div>
          </div>
          <StatsSample look="pairs" />
          <PercentileScale track={<TrackSample look="percentile" />} ends={ends} />
          {chart}
        </div>
      }
    />
  );
}
