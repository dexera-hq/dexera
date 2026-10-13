import type { assetCurves } from "./analytics";
import { type DemoPortfolio, netPnl, type Period } from "./model";
import { previousPerformanceWindow, relativeChange } from "./performance";

export type AssetSeries = ReturnType<typeof assetCurves>[number];
export const MAX_VISIBLE_ASSETS = 8;

/** Membership follows closed-trade frequency; display ordering is independent. */
export function visibleAssets(series: AssetSeries[]) {
  return [...series]
    .filter((asset) => asset.count > 0)
    .sort((a, b) => b.count - a.count || a.asset.localeCompare(b.asset))
    .slice(0, MAX_VISIBLE_ASSETS)
    .map((s) => s.asset);
}

export function previousAssetResults(data: DemoPortfolio, period: Period) {
  const window = previousPerformanceWindow(data, period);
  if (!window) return null;
  const results = new Map<string, number>();
  for (const trade of data.trades) {
    if (trade.exit && trade.exit.date > window.start && trade.exit.date <= window.end)
      results.set(trade.asset, (results.get(trade.asset) ?? 0) + netPnl(trade));
  }
  return results;
}

export function assetChange(values: number[], previous: number | null) {
  return {
    percent: relativeChange((values.at(-1) ?? 0) - (values[0] ?? 0), previous),
    // A round trip with a zero net change is not a flat trend.
    flat: values.every((value) => value === values[0]),
  };
}

export function assetDomain(values: number[]) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  if (low === high) return { low: 0, high: 100 };
  const unit = 10 ** Math.floor(Math.log10((high - low) / 3));
  const step = [1, 2, 5, 10].find((size) => size * unit >= (high - low) / 3)! * unit;
  return { low: Math.floor(low / step) * step, high: Math.ceil(high / step) * step };
}
