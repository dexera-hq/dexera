import type { PortfolioView } from "./analytics";
import { type DemoPortfolio, type Period, snapshotAt } from "./model";

export type PerformanceCurve = PortfolioView["curve"];
export type PerformanceMetric = "equity" | "realized" | "unrealized" | "drawdown";

/** Complete adjacent windows share a boundary observation, never a closed-trade result. */
export function previousPerformanceWindow(data: DemoPortfolio, period: Period) {
  if (period === "all") return null;
  const days = period === "7d" ? 7 : 30;
  const end = data.points.length - 1 - days;
  const start = end - days;
  if (start < 0) return null;
  return {
    start: data.points[start]!.date,
    end: data.points[end]!.date,
    points: data.points.slice(start, end + 1),
  };
}

export function previousPerformance(data: DemoPortfolio, period: Period): PerformanceCurve | null {
  const window = previousPerformanceWindow(data, period);
  if (!window) return null;
  const points = window.points.map((point) => snapshotAt(data, point));
  let peak = points[0]!.equityCents;
  return points.map((point) => {
    peak = Math.max(peak, point.equityCents);
    return { ...point, drawdownPct: ((point.equityCents - peak) / peak) * 100 };
  });
}

/** A negative reference keeps the direction of an improvement; zero has no relative return. */
export function relativeChange(current: number, previous: number | null): number | null {
  return previous === null || previous === 0
    ? null
    : ((current - previous) / Math.abs(previous)) * 100;
}

export function performanceChanges(view: PortfolioView, previous: PerformanceCurve | null) {
  const current = view.curve.at(-1)!;
  const prior = previous?.at(-1);
  return {
    equity: view.changePct,
    realized: relativeChange(
      view.realizedCents,
      prior ? performanceValue(prior, previous![0]!, "realized") : null,
    ),
    unrealized: relativeChange(current.unrealizedCents, prior?.unrealizedCents ?? null),
    drawdown: prior ? current.drawdownPct - prior.drawdownPct : null,
  } satisfies Record<PerformanceMetric, number | null>;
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
