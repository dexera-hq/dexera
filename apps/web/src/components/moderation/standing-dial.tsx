"use client";

import { ElasticSlider } from "@/components/arc/elastic-slider/elastic-slider";
import type { Stop } from "./standing";
import styles from "./standing-dial.module.css";

/** Where someone stands, as a scale to drag along. Nothing happens until it is confirmed. */
export function StandingDial({
  label,
  stops,
  value,
  onChange,
  disabled = false,
  quiet = false,
}: {
  label: string;
  stops: readonly Stop[];
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  /** Its name and value are shown elsewhere; assistive technology still reads them. */
  quiet?: boolean;
}) {
  return (
    <div className={styles.dial} data-tone={stops[value]?.tone} data-quiet={quiet || undefined}>
      <ElasticSlider
        label={label}
        min={0}
        max={stops.length - 1}
        largeStep={1}
        tag={!quiet}
        value={value}
        onValueChange={onChange}
        marks={stops.map((stop, index) => ({ value: index, label: stop.mark }))}
        format={(index) => stops[index]?.name ?? ""}
        disabled={disabled}
      />
    </div>
  );
}
