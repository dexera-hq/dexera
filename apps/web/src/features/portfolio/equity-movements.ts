import type { PortfolioMovementKind } from "@dexera/api-client";
import type { Trade } from "./model";

export type EquityContributor = {
  id: string;
  label: string;
  detail: string;
  value: number;
  trade?: Trade;
  /** A whole market rather than one trade. */
  market?: boolean;
};
export type EquityMovement = {
  key: PortfolioMovementKind;
  label: string;
  description: string;
  value: number;
  from: number;
  to: number;
  total: boolean;
  entries: EquityContributor[];
};

/** Keep the observed bridge prominent; rounded ticks do not expand the cropped domain. */
export function equityDomain(movements: readonly EquityMovement[], equity: number) {
  const levels = movements.flatMap((item) => (item.total ? [item.to] : [item.from, item.to]));
  const low = Math.min(...levels);
  const high = Math.max(...levels);
  const padding = Math.max(100, (high - low) * 0.06, high === low ? Math.abs(equity) * 0.005 : 0);
  const min = low >= 0 ? Math.max(0, low - padding) : low - padding;
  const max = high + padding;
  const rough = (max - min) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((value) => value * magnitude >= rough)! * magnitude;
  const first = Math.ceil(min / step) * step;
  const ticks = Array.from(
    { length: Math.floor((max - first) / step) + 1 },
    (_, index) => first + index * step,
  );
  return { min, max, ticks };
}
