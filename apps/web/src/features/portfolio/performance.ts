import type { PortfolioView } from "./analytics";

export type PerformanceCurve = PortfolioView["curve"];
export type PerformanceMetric = "equity" | "realized" | "unrealized" | "drawdown";

export function performanceValue(
  point: PerformanceCurve[number],
  _start: PerformanceCurve[number],
  metric: PerformanceMetric,
) {
  if (metric === "equity") return point.equityCents;
  if (metric === "realized") return point.realizedCents;
  if (metric === "unrealized") return point.unrealizedCents;
  return point.drawdownPct;
}
