"use client";

import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import {
  isTerminalInterval,
  TERMINAL_INTERVALS,
  type TerminalInterval,
} from "@/lib/chart-interval";

const options = TERMINAL_INTERVALS.map((value) => ({ value, label: value }));

export function IntervalControl({
  interval,
  onChange,
  className,
}: {
  interval: TerminalInterval;
  onChange: (value: TerminalInterval) => void;
  className?: string;
}) {
  return (
    <SegmentedControl
      className={className}
      label="Interval"
      options={options}
      value={interval}
      onValueChange={(value) => {
        if (isTerminalInterval(value)) onChange(value);
      }}
    />
  );
}
