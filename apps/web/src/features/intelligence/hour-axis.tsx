import { AXIS_HOURS, AXIS_SAMPLE, hourName } from "./day";
import styles from "./intelligence.module.css";

/** Midnight, 6, noon and 18 under a day's columns, or words in their place for a skeleton. */
export function HourAxis(props: { start: number } | { sample: true }) {
  const names =
    "start" in props ? AXIS_HOURS.map((hour) => hourName(props.start, hour)) : AXIS_SAMPLE;
  return (
    <span className={styles.axis} aria-hidden="true">
      {names.map((name, index) => (
        <span key={AXIS_HOURS[index]}>{name}</span>
      ))}
    </span>
  );
}
