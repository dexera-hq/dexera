import type { PortfolioView } from "./analytics";
import { type DemoPortfolio, type Period, snapshotAt } from "./model";

export type PerformanceCurve = PortfolioView["curve"];
export type PerformanceMetric = "equity" | "realized" | "unrealized" | "drawdown";

/** Equal daily windows share one boundary observation, never a closed-trade result. */
export function previousPerformance(data: DemoPortfolio, period: Period): PerformanceCurve | null {
  if (period === "all") return null;
  const days = period === "7d" ? 7 : 30;
  const end = data.points.length - 1 - days;
  const start = end - days;
  if (start < 0) return null;
  const points = data.points.slice(start, end + 1).map((point) => snapshotAt(data, point));
  let peak = points[0]!.equityCents;
  return points.map((point) => {
    peak = Math.max(peak, point.equityCents);
    return { ...point, drawdownPct: ((point.equityCents - peak) / peak) * 100 };
  });
}

export function performanceValue(
  point: PerformanceCurve[number],
  start: PerformanceCurve[number],
  metric: PerformanceMetric,
) {
  if (metric === "equity") return point.equityCents;
  if (metric === "realized") return point.realizedCents - start.realizedCents;
  if (metric === "unrealized") return point.unrealizedCents;
  return point.drawdownPct;
}
