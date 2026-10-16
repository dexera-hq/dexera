import type { PortfolioView, Side } from "./model";

export type PairExposure = PortfolioView["exposure"]["pairs"][number];
export type ExposureNode = {
  id: string;
  pair: string;
  side?: Side;
  label: string;
  value: number;
  parentValue: number;
  totalValue: number;
  color: string;
};
export type ArcGeometry = {
  start: number;
  end: number;
  inner: number;
  outer: number;
  opacity: number;
};
export type ExposureArc = { node: ExposureNode; geometry: ArcGeometry };
export const TAU = Math.PI * 2;
export const CHART_SIZE = 340;
const HOLE = 62;
const EDGE = 166;
const EPSILON = 0.000001;

const PALETTE = [
  "var(--series-1)",
  "var(--series-2)",
  "var(--series-3)",
  "var(--series-4)",
  "color-mix(in oklab, var(--foreground) 72%, var(--surface))",
  "color-mix(in oklab, var(--series-1) 60%, var(--foreground))",
  "color-mix(in oklab, var(--series-2) 60%, var(--foreground))",
  "color-mix(in oklab, var(--foreground) 46%, var(--surface))",
];

/** A pair keeps its colour when other instruments enter or leave the snapshot. */
function pairColor(instrument: string) {
  let hash = 2166136261;
  for (const char of instrument) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return PALETTE[(hash >>> 0) % PALETTE.length]!;
}

/** Partition supplied notionals only. No financial amounts are calculated here. */
export function exposureArcs(
  pairs: PairExposure[],
  total: number,
  focus: string | null,
): ExposureArc[] {
  const selected = pairs.find((pair) => pair.instrument === focus);
  let cursor = 0;
  const spans = pairs.map((pair) => {
    const start = cursor;
    cursor += total > 0 ? (pair.grossCents / total) * TAU : 0;
    return { pair, start, end: Math.min(TAU, cursor) };
  });
  const focused = spans.find(({ pair }) => pair === selected);
  const angle = (value: number) =>
    focused
      ? Math.max(0, Math.min(TAU, ((value - focused.start) / (focused.end - focused.start)) * TAU))
      : value;
  return spans.flatMap(({ pair, start, end }): ExposureArc[] => {
    const parent: ExposureNode = {
      id: pair.instrument,
      pair: pair.instrument,
      label: pair.instrument,
      value: pair.grossCents,
      parentValue: total,
      totalValue: total,
      color: pairColor(pair.instrument),
    };
    const split = start + (end - start) * (pair.longCents / pair.grossCents);
    return [
      {
        node: parent,
        geometry: {
          start: angle(start),
          end: angle(end),
          inner: HOLE,
          outer: focused ? HOLE : 111,
          opacity: focused ? 0 : 1,
        },
      },
      ...(["long", "short"] as const).map(
        (side): ExposureArc => ({
          node: {
            ...parent,
            id: `${pair.instrument}/${side}`,
            side,
            label: side === "long" ? "Long" : "Short",
            value: side === "long" ? pair.longCents : pair.shortCents,
            parentValue: pair.grossCents,
            color: side === "long" ? "var(--portfolio-gain)" : "var(--portfolio-loss)",
          },
          geometry: {
            start: angle(side === "long" ? start : split),
            end: angle(side === "long" ? split : end),
            inner: focused ? HOLE : 111,
            outer: EDGE,
            opacity: !focused || pair === selected ? 1 : 0,
          },
        }),
      ),
    ];
  });
}

export function interpolateArc(from: ArcGeometry, to: ArcGeometry, progress: number): ArcGeometry {
  const mix = (a: number, b: number) => a + (b - a) * progress;
  return {
    start: mix(from.start, to.start),
    end: mix(from.end, to.end),
    inner: mix(from.inner, to.inner),
    outer: mix(from.outer, to.outer),
    opacity: mix(from.opacity, to.opacity),
  };
}

export function polar(angle: number, radius: number) {
  return { x: Math.sin(angle) * radius, y: -Math.cos(angle) * radius };
}

const point = (angle: number, radius: number) => {
  const { x, y } = polar(angle, radius);
  return `${x.toFixed(4)},${y.toFixed(4)}`;
};

/** Two arcs per edge also handle a single part occupying a complete circle. */
export function annularPath({ start, end, inner, outer }: ArcGeometry) {
  if (end - start < EPSILON || outer - inner < EPSILON) return "";
  const middle = (start + end) / 2;
  return `M${point(start, outer)} A${outer},${outer} 0 0 1 ${point(middle, outer)} A${outer},${outer} 0 0 1 ${point(end, outer)} L${point(end, inner)} A${inner},${inner} 0 0 0 ${point(middle, inner)} A${inner},${inner} 0 0 0 ${point(start, inner)} Z`;
}

/** Labels follow the ring and reverse on its lower half to remain upright. */
export function arcLabel(geometry: ArcGeometry, textWidth: number) {
  const { start, end, inner, outer } = geometry;
  const radius = (inner + outer) / 2;
  const middle = (start + end) / 2;
  const half = Math.min((end - start) / 2, Math.PI * 0.8);
  const reverse = middle > Math.PI / 2 && middle < Math.PI * 1.5;
  const a = middle + (reverse ? half : -half);
  const b = middle + (reverse ? -half : half);
  return {
    path: `M${point(a, radius)} A${radius},${radius} 0 ${half > Math.PI / 2 ? 1 : 0} ${reverse ? 0 : 1} ${point(b, radius)}`,
    visible: (end - start) * radius > textWidth + 20 && outer - inner > 18,
  };
}

export function hitArc(arcs: ExposureArc[], x: number, y: number): ExposureNode | null {
  const radius = Math.hypot(x, y);
  const angle = (Math.atan2(x, -y) + TAU) % TAU;
  for (let i = arcs.length - 1; i >= 0; i--) {
    const arc = arcs[i]!;
    const g = arc.geometry;
    if (
      g.opacity > 0.1 &&
      g.end - g.start > EPSILON &&
      g.outer - g.inner > 1 &&
      radius >= g.inner &&
      radius <= g.outer &&
      angle >= g.start &&
      angle <= g.end
    )
      return arc.node;
  }
  return null;
}

export function relatedNode(node: ExposureNode, active: ExposureNode | undefined) {
  return !active || node.id === active.id || node.id === active.pair || node.pair === active.id;
}
