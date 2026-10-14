import type { PortfolioView } from "./model";
export type AssetSeries = PortfolioView["assetSeries"][number];

export function assetDomain(values: number[]) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  if (low === high) return { low: 0, high: 100 };
  const unit = 10 ** Math.floor(Math.log10((high - low) / 3));
  const step = [1, 2, 5, 10].find((size) => size * unit >= (high - low) / 3)! * unit;
  return { low: Math.floor(low / step) * step, high: Math.ceil(high / step) * step };
}
