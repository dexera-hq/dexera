import type { ReactNode } from "react";
import type { Side } from "./labels";
import styles from "./stat.module.css";

/** How a list of figures sits: in a row that wraps, as tiles on their own surfaces, or two by two
 *  inside a card. */
type StatsLook = "row" | "tiles" | "pairs";

/** Figures that head a view, each a label, a value and a note. */
export function Stats({
  look = "row",
  className,
  children,
}: {
  look?: StatsLook;
  className?: string;
  children: ReactNode;
}) {
  return (
    <dl className={[styles.stats, className].filter(Boolean).join(" ")} data-look={look}>
      {children}
    </dl>
  );
}

/** One figure: what it is, its value in the color of the side it points to, and a note. */
export function Stat({
  label,
  value,
  note,
  side,
}: {
  label: string;
  value: string;
  note: string;
  side?: Side | undefined;
}) {
  return (
    <div className={styles.stat}>
      <dt className={styles.statLabel}>{label}</dt>
      <dd className={styles.statValue} data-direction={side}>
        {value}
      </dd>
      <dd className={styles.statNote}>{note}</dd>
    </div>
  );
}

/** Four figures' filler, as tall as the real ones. */
export function StatsSample({
  look = "row",
  count = 4,
  className,
}: {
  look?: StatsLook;
  /** How many figures the real row has. */
  count?: number;
  className?: string;
}) {
  return (
    <div className={[styles.stats, className].filter(Boolean).join(" ")} data-look={look}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={styles.stat}>
          <span className={styles.statLabel}>Figure</span>
          <span className={styles.statValue}>Value</span>
          <span className={styles.statNote}>A short note</span>
        </div>
      ))}
    </div>
  );
}
