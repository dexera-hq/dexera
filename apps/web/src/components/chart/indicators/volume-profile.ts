import { ChartBarLineIcon } from "@hugeicons/core-free-icons";
import { fillDevicePaths, rule } from "../frame";
import { closedUp, rangeOver } from "../math";
import type { ChartBar } from "../types";
import { defineIndicator, INDICATOR_CATEGORIES } from "./indicator";

/** The share of the volume that the value area holds around the point of control. */
const VALUE_AREA = 0.7;

export type VolumeProfile = {
  /** The lowest price and the height of each row. */
  low: number;
  row: number;
  /** Up and down volume per row, bottom to top. */
  up: number[];
  down: number[];
  /** The row with the most volume, and the rows of the value area around it. */
  control: number;
  valueArea: { from: number; to: number };
};

/** The price in the middle of the profile's point of control. */
const controlPrice = (profile: VolumeProfile) =>
  profile.low + (profile.control + 0.5) * profile.row;

/**
 * The volume of bars `from` to `to` by price: each bar's volume spread evenly over the rows its
 * range covers, as up or down volume by whether it closed up.
 */
export function volumeProfile(
  bars: readonly ChartBar[],
  from: number,
  to: number,
  rows: number,
): VolumeProfile | null {
  const span = rangeOver(bars, from, to, (bar, include) => {
    include(bar.low);
    include(bar.high);
  });
  if (!span || span.max <= span.min) return null;
  const { min: low, max: high } = span;
  const row = (high - low) / rows;
  const up = new Array<number>(rows).fill(0);
  const down = new Array<number>(rows).fill(0);
  for (let index = Math.max(0, from); index <= to && index < bars.length; index += 1) {
    const bar = bars[index];
    if (!bar) continue;
    const first = Math.min(rows - 1, Math.floor((bar.low - low) / row));
    const last = Math.min(rows - 1, Math.floor((bar.high - low) / row));
    const share = bar.volume / (last - first + 1);
    const side = closedUp(bar) ? up : down;
    for (let at = first; at <= last; at += 1) side[at] = (side[at] ?? 0) + share;
  }
  const total = up.map((value, index) => value + (down[index] ?? 0));
  let control = 0;
  for (let index = 1; index < rows; index += 1) {
    if ((total[index] ?? 0) > (total[control] ?? 0)) control = index;
  }
  // The value area grows from the point of control toward whichever neighbour holds more.
  const sum = total.reduce((acc, value) => acc + value, 0);
  let held = total[control] ?? 0;
  let bottom = control;
  let top = control;
  while (held < sum * VALUE_AREA && (bottom > 0 || top < rows - 1)) {
    const below = bottom > 0 ? (total[bottom - 1] ?? 0) : -1;
    const above = top < rows - 1 ? (total[top + 1] ?? 0) : -1;
    if (above >= below) {
      top += 1;
      held += above;
    } else {
      bottom -= 1;
      held += below;
    }
  }
  return { low, row, up, down, control, valueArea: { from: bottom, to: top } };
}

/**
 * Volume by price over the visible bars, as rows against the right edge of the price pane. It is
 * not a value per bar, so it paints through the study's `draw` hook rather than plots, and it
 * follows the view as it scrolls and zooms.
 */
export const visibleRangeVolumeProfile = defineIndicator({
  type: "volume-profile",
  name: "Volume profile (visible range)",
  icon: ChartBarLineIcon,
  category: INDICATOR_CATEGORIES.volume,
  description: "Volume traded at each price across the bars in view, with its point of control.",
  keywords: ["VPVR", "VRVP", "profile", "point of control", "POC", "value area"],
  placement: "overlay",
  options: {
    rows: {
      kind: "number",
      label: "Rows",
      default: 24,
      min: 6,
      max: 120,
      step: 1,
    },
    width: {
      kind: "number",
      label: "Width (% of the plot)",
      default: 25,
      min: 5,
      max: 60,
      step: 1,
    },
  },
  label: (options) => `VP ${options.rows}`,
  create: (options) => {
    let bars: readonly ChartBar[] = [];
    let version = 0;
    let cached: { key: string; profile: VolumeProfile | null } = {
      key: "",
      profile: null,
    };
    const profileOf = (from: number, to: number) => {
      const key = `${from}:${to}:${version}`;
      if (cached.key !== key)
        cached = { key, profile: volumeProfile(bars, from, to, options.rows) };
      return cached.profile;
    };
    return {
      update: (next) => {
        bars = next;
        version += 1;
      },
      plots: [],
      // Drawn over the price's own range, so it adds nothing to the scale.
      range: () => null,
      legend: (_index, paint) => {
        const profile = cached.profile;
        if (!profile) return [];
        const price = controlPrice(profile);
        return [
          {
            label: "POC",
            value: paint.format(price),
            color: paint.color("accent"),
          },
        ];
      },
      draw: (frame, paint) => {
        const { ctx, dpr, width, y } = frame;
        const profile = profileOf(frame.from, frame.to);
        if (!profile) return;
        // The point of control holds the most volume, so its row spans the full width.
        const most = (profile.up[profile.control] ?? 0) + (profile.down[profile.control] ?? 0);
        if (most <= 0) return;
        const reach = (width * options.width) / 100;
        const up = new Path2D();
        const down = new Path2D();
        const outsideUp = new Path2D();
        const outsideDown = new Path2D();
        for (let index = 0; index < profile.up.length; index += 1) {
          const top = Math.round(y(profile.low + (index + 1) * profile.row) * dpr);
          const bottom = Math.round(y(profile.low + index * profile.row) * dpr);
          const height = Math.max(1, bottom - top - Math.max(1, Math.round(dpr)));
          const upWidth = Math.round(((profile.up[index] ?? 0) / most) * reach * dpr);
          const downWidth = Math.round(((profile.down[index] ?? 0) / most) * reach * dpr);
          const right = Math.round(width * dpr);
          const inside = index >= profile.valueArea.from && index <= profile.valueArea.to;
          (inside ? up : outsideUp).rect(right - upWidth, top, upWidth, height);
          (inside ? down : outsideDown).rect(right - upWidth - downWidth, top, downWidth, height);
        }
        // The value area stands out from the volume outside it.
        fillDevicePaths(ctx, [
          { path: up, color: paint.color("up"), alpha: 0.32 },
          { path: down, color: paint.color("down"), alpha: 0.32 },
          { path: outsideUp, color: paint.color("up"), alpha: 0.14 },
          { path: outsideDown, color: paint.color("down"), alpha: 0.14 },
        ]);
        // The point of control across the plot.
        rule(frame, y(controlPrice(profile)), paint.color("accent"), {
          width: 1,
        });
      },
    };
  },
});
