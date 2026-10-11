/** Presentation-only arithmetic for the public demo. Authoritative portfolio accounting belongs in Rust. */
export type Asset = string;
export type Side = "long" | "short";
export type Period = "7d" | "30d" | "all";
export type Outcome = "all" | "wins" | "losses";

export type DemoTrade = {
  id: string;
  asset: Asset;
  side: Side;
  quantityMicros: number;
  entryDate: string;
  entryPriceCents: number;
  entryFeeCents: number;
  note: string;
  exit: { date: string; priceCents: number; feeCents: number } | null;
};
export type DemoPoint = { date: string; prices: Record<Asset, number> };
export type DemoPortfolio = {
  version: 1;
  source: "demo";
  currency: "USD";
  initialBalanceCents: number;
  points: DemoPoint[];
  trades: DemoTrade[];
};

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const integer = (value: unknown, min = 0, max = 100_000_000) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
const date = (value: unknown): value is string =>
  typeof value === "string" &&
  /^2026-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;

/** The fixture is still a runtime input: bound its size and reject incomplete or contradictory records. */
export function parseDemoPortfolio(value: unknown): DemoPortfolio {
  const invalid = () => {
    throw new Error("Invalid portfolio demo");
  };
  if (
    !object(value) ||
    value.version !== 1 ||
    value.source !== "demo" ||
    value.currency !== "USD" ||
    !integer(value.initialBalanceCents, 1, 1_000_000_000) ||
    !Array.isArray(value.points) ||
    value.points.length > 366 ||
    !Array.isArray(value.trades) ||
    value.trades.length > 100
  )
    return invalid();
  const dates = new Map<string, Record<string, unknown>>();
  let assets: string[] | undefined;
  let previous: string | undefined;
  for (const point of value.points) {
    if (
      !object(point) ||
      !date(point.date) ||
      !object(point.prices) ||
      (previous && Date.parse(point.date) - Date.parse(previous) !== 86_400_000)
    )
      return invalid();
    const symbols = Object.keys(point.prices);
    assets ??= symbols;
    if (
      !symbols.length ||
      symbols.length > 32 ||
      symbols.length !== assets.length ||
      !symbols.every((asset) => /^[A-Z][A-Z0-9]{0,11}$/.test(asset)) ||
      !assets.every((asset) => integer((point.prices as Record<string, unknown>)[asset], 1))
    )
      return invalid();
    dates.set(point.date, point.prices);
    previous = point.date;
  }
  const ids = new Set<string>();
  for (const trade of value.trades) {
    if (
      !object(trade) ||
      typeof trade.id !== "string" ||
      !/^DEMO-\d{3}$/.test(trade.id) ||
      ids.has(trade.id) ||
      typeof trade.asset !== "string" ||
      !assets?.includes(trade.asset) ||
      !["long", "short"].includes(trade.side as string) ||
      !integer(trade.quantityMicros, 1, 100_000_000) ||
      !date(trade.entryDate) ||
      !integer(trade.entryPriceCents, 1) ||
      !integer(trade.entryFeeCents) ||
      !Number.isSafeInteger(Number(trade.quantityMicros) * Number(trade.entryPriceCents)) ||
      typeof trade.note !== "string" ||
      trade.note.length > 400 ||
      dates.get(trade.entryDate)?.[trade.asset as Asset] !== trade.entryPriceCents
    )
      return invalid();
    // The opening observation is the funded account, before any trades.
    if (trade.entryDate === (value.points[0] as DemoPoint | undefined)?.date) return invalid();
    if (trade.exit !== null) {
      if (
        !object(trade.exit) ||
        !date(trade.exit.date) ||
        trade.exit.date <= trade.entryDate ||
        !integer(trade.exit.priceCents, 1) ||
        !integer(trade.exit.feeCents) ||
        dates.get(trade.exit.date)?.[trade.asset as Asset] !== trade.exit.priceCents
      )
        return invalid();
    }
    for (const prices of dates.values()) {
      if (
        !Number.isSafeInteger(Number(prices[trade.asset as Asset]) * Number(trade.quantityMicros))
      )
        return invalid();
    }
    ids.add(trade.id);
  }
  const result = value as DemoPortfolio;
  // A nonpositive equity path would need liquidation rules outside this demonstration.
  if (result.points.some((point) => snapshotAt(result, point).equityCents <= 0)) return invalid();
  return result;
}

/** Round each marked P&L to the nearest cent, ties away from zero, for either direction. */
export function grossPnl(trade: DemoTrade, priceCents: number): number {
  const signed =
    (priceCents - trade.entryPriceCents) * trade.quantityMicros * (trade.side === "long" ? 1 : -1);
  const rounded = Math.round(Math.abs(signed) / 1_000_000);
  return rounded === 0 ? 0 : Math.sign(signed) * rounded;
}
export const tradeFees = (trade: DemoTrade) => trade.entryFeeCents + (trade.exit?.feeCents ?? 0);
export const netPnl = (trade: DemoTrade) =>
  trade.exit ? grossPnl(trade, trade.exit.priceCents) - tradeFees(trade) : 0;

export function snapshotAt(data: DemoPortfolio, point: DemoPoint) {
  const entered = data.trades.filter((trade) => trade.entryDate <= point.date);
  const closed = entered.filter((trade) => trade.exit && trade.exit.date <= point.date);
  const open = entered.filter((trade) => !trade.exit || trade.exit.date > point.date);
  const realizedCents = closed.reduce((sum, trade) => sum + netPnl(trade), 0);
  const openFeesCents = open.reduce((sum, trade) => sum + trade.entryFeeCents, 0);
  const unrealizedCents = open.reduce(
    (sum, trade) => sum + grossPnl(trade, point.prices[trade.asset]!),
    0,
  );
  const cashCents = data.initialBalanceCents + realizedCents - openFeesCents;
  return {
    date: point.date,
    equityCents: cashCents + unrealizedCents,
    cashCents,
    unrealizedCents,
    openFeesCents,
    realizedCents,
  };
}

export function portfolioView(data: DemoPortfolio, period: Period) {
  const last = data.points.at(-1);
  if (!last) return null;
  const startIndex =
    period === "all" ? 0 : Math.max(0, data.points.length - 1 - (period === "7d" ? 7 : 30));
  const points = data.points.slice(startIndex).map((point) => snapshotAt(data, point));
  const start = points[0]!;
  const current = points.at(-1)!;
  let peak = start.equityCents;
  const curve = points.map((point) => {
    peak = Math.max(peak, point.equityCents);
    return { ...point, drawdownPct: ((point.equityCents - peak) / peak) * 100 };
  });
  const closed = data.trades.filter(
    (trade) => trade.exit && trade.exit.date > start.date && trade.exit.date <= last.date,
  );
  const wins = closed.filter((trade) => netPnl(trade) > 0);
  const losses = closed.filter((trade) => netPnl(trade) < 0);
  const average = (trades: DemoTrade[]) =>
    trades.length
      ? Math.round(trades.reduce((sum, trade) => sum + netPnl(trade), 0) / trades.length)
      : null;
  const positions = data.trades
    .filter((trade) => !trade.exit)
    .map((trade) => ({
      ...trade,
      markPriceCents: last.prices[trade.asset]!,
      unrealizedCents: grossPnl(trade, last.prices[trade.asset]!),
      notionalCents: Math.round((last.prices[trade.asset]! * trade.quantityMicros) / 1_000_000),
    }));
  return {
    assets: Object.keys(last.prices).sort(),
    start,
    current,
    curve,
    closed,
    positions,
    realizedCents: closed.reduce((sum, trade) => sum + netPnl(trade), 0),
    changeCents: current.equityCents - start.equityCents,
    changePct: ((current.equityCents - start.equityCents) / start.equityCents) * 100,
    maxDrawdownPct: Math.min(...curve.map((point) => point.drawdownPct)),
    winRate: closed.length ? (wins.length / closed.length) * 100 : null,
    wins: wins.length,
    losses: losses.length,
    averageWinCents: average(wins),
    averageLossCents: average(losses),
    feesCents: closed.reduce((sum, trade) => sum + tradeFees(trade), 0),
  };
}

export function filterTrades(
  trades: DemoTrade[],
  query: string,
  side: "all" | Side,
  outcome: Outcome,
) {
  const search = query.trim().toLowerCase();
  return trades.filter(
    (trade) =>
      `${trade.asset} ${trade.id}`.toLowerCase().includes(search) &&
      (side === "all" || trade.side === side) &&
      (outcome === "all" || (outcome === "wins" ? netPnl(trade) > 0 : netPnl(trade) < 0)),
  );
}

const moneyFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
});
export const money = (cents: number) => moneyFormat.format(cents / 100);
export const signedMoney = (cents: number) => `${cents > 0 ? "+" : ""}${money(cents)}`;
const compactMoneyFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});
export const compactMoney = (cents: number) => compactMoneyFormat.format(cents / 100);
export const percent = (value: number) => `${value.toFixed(2)}%`;
export const quantity = (micros: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 }).format(micros / 1_000_000);
export const dayLabel = (date: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(date),
  );
