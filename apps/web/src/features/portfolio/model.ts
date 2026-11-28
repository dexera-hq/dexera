import type {
  PortfolioContributionKind,
  PortfolioMovementKind,
  PortfolioOutcome,
  PortfolioPeriod,
  PortfolioPoint,
  PortfolioSide,
  PortfolioSnapshot,
  PortfolioStatistics,
  PortfolioTrade,
} from "@dexera/api-client";
import type { EquityMovement } from "./equity-movements";

export type Side = PortfolioSide;
export type Period = PortfolioPeriod;
export type Outcome = PortfolioOutcome;

/** Convert fixed decimals to safe display units only. Accounting stays in Rust. */
function units(value: string, precision: number): number {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  if (fraction.length > precision) throw new Error("Invalid display precision");
  const result = Number(BigInt(`${whole}${fraction.padEnd(precision, "0")}`)) * (negative ? -1 : 1);
  if (!Number.isSafeInteger(result)) throw new Error("Unsafe portfolio display amount");
  return result;
}
const cents = (value: string) => units(value, 2);
const optionalCents = (value: string | null | undefined) => (value == null ? null : cents(value));
const instant = (value: number) => new Date(value).toISOString();
const priceCents = (value: string) => Number(value) * 100;

function tradeView(trade: PortfolioTrade) {
  return {
    id: trade.id,
    asset: trade.asset,
    instrument: trade.instrument,
    side: trade.side,
    quantityMicros: units(trade.quantity, 6),
    entryDate: instant(trade.entry_at_ms),
    entryPriceCents: priceCents(trade.entry_price),
    entryFeeCents: cents(trade.entry_fee),
    note: trade.note,
    grossCents: cents(trade.gross_pnl),
    netCents: optionalCents(trade.net_pnl),
    feesCents: cents(trade.fees),
    exit: trade.exit
      ? {
          date: instant(trade.exit.at_ms),
          priceCents: priceCents(trade.exit.price),
          feeCents: cents(trade.exit.fee),
        }
      : null,
  };
}
export type Trade = ReturnType<typeof tradeView>;
const pointView = (point: PortfolioPoint) => ({
  date: instant(point.at_ms).slice(0, 10),
  atMs: point.at_ms,
  cashCents: cents(point.cash),
  equityCents: cents(point.equity),
  unrealizedCents: cents(point.unrealized),
  realizedCents: cents(point.realized),
  drawdownPct: point.drawdown_pct,
});
function statistics(value: PortfolioStatistics) {
  return {
    count: value.count,
    wins: value.wins,
    losses: value.losses,
    winRate: value.win_rate ?? null,
    winningCents: cents(value.winning),
    losingCents: cents(value.losing),
    realizedCents: cents(value.realized),
    grossWinsCents: cents(value.gross_wins),
    grossLossesCents: cents(value.gross_losses),
    feesCents: cents(value.fees),
    profitFactor: value.profit_factor ?? null,
    averageCents: optionalCents(value.average),
    averageWinCents: optionalCents(value.average_win),
    averageLossCents: optionalCents(value.average_loss),
    payoff: value.payoff ?? null,
    holdingDays: value.holding_days ?? null,
    bestCents: optionalCents(value.best),
    worstCents: optionalCents(value.worst),
  };
}
const MOVEMENTS: Record<PortfolioMovementKind, [string, string]> = {
  start: ["Starting equity", "Cash balance plus open P&L at the start of the period."],
  gains: ["Realized gains", "Gross gains from trades closed in this period, before fees."],
  unrealized: [
    "Unrealized change",
    "Ending minus opening P&L. Closing a position releases its opening P&L here.",
  ],
  losses: ["Realized losses", "Gross losses from trades closed in this period, before fees."],
  fees: ["Trading fees", "Entry and exit fees paid in this period, including open positions."],
  end: ["Ending equity", "Cash balance plus open P&L at the end of the period."],
};
const DETAILS: Record<PortfolioContributionKind, string> = {
  cash: "After realized P&L and paid fees",
  open_pnl: "Marked value of open positions",
  closed_trade: "Closed",
  released_pnl: "Opening P&L released on close",
  changed_pnl: "Change in open P&L",
  entry_fee: "Entry fee",
  exit_fee: "Exit fee",
  both_fees: "Entry + exit fees",
};

/** One atomic projection of a validated API snapshot. No financial values are recomputed. */
export function portfolioView(snapshot: PortfolioSnapshot) {
  if (!snapshot.current) {
    if (snapshot.curve.length) throw new Error("Portfolio has no current observation");
    return null;
  }
  const curve = snapshot.curve.map(pointView);
  const start = curve[0];
  if (
    !start ||
    curve.at(-1)!.atMs !== snapshot.current.at_ms ||
    snapshot.assets.some((asset) => asset.values.length !== curve.length) ||
    (snapshot.previous && snapshot.previous.length !== curve.length) ||
    snapshot.movements.length !== 6
  )
    throw new Error("Inconsistent portfolio snapshot");
  const trades = new Map(snapshot.trades.map((trade) => [trade.id, tradeView(trade)]));
  const lookup = (id: string) => {
    const trade = trades.get(id);
    if (!trade) throw new Error("Unknown portfolio trade");
    return trade;
  };
  const closed = (id: string) => {
    const trade = lookup(id);
    if (!trade.exit || trade.netCents === null) throw new Error("Invalid closed portfolio trade");
    return trade;
  };
  const stats = statistics(snapshot.stats);
  const movements: EquityMovement[] = snapshot.movements.map((movement) => ({
    key: movement.kind,
    label: MOVEMENTS[movement.kind][0],
    description: MOVEMENTS[movement.kind][1],
    value: cents(movement.value),
    from: cents(movement.from),
    to: cents(movement.to),
    total: movement.kind === "start" || movement.kind === "end",
    entries: movement.entries.map((entry) => {
      const trade = entry.trade_id ? lookup(entry.trade_id) : undefined;
      return {
        id: entry.id,
        label: trade?.asset ?? (entry.kind === "cash" ? "Cash balance" : "Open P&L"),
        detail: `${DETAILS[entry.kind]}${entry.kind === "closed_trade" && trade?.exit ? ` ${dayLabel(trade.exit.date)}` : ""}${trade ? ` · ${trade.id}` : ""}`,
        value: cents(entry.value),
        ...(trade ? { trade } : {}),
      };
    }),
  }));
  return {
    observedAtMs: snapshot.observed_at_ms,
    period: snapshot.period,
    source: snapshot.source,
    prices: {
      source: snapshot.prices.source,
      asOfMs: snapshot.prices.as_of_ms,
      stale: snapshot.prices.stale,
    },
    start,
    current: pointView(snapshot.current),
    curve,
    previous: snapshot.previous?.map(pointView) ?? null,
    changes: {
      equity: snapshot.changes.equity ?? null,
      realized: snapshot.changes.realized ?? null,
      unrealized: snapshot.changes.unrealized ?? null,
      drawdown: snapshot.changes.drawdown ?? null,
    },
    changeCents: cents(snapshot.insights.change),
    changePct: snapshot.changes.equity ?? 0,
    stats,
    ...stats,
    maxDrawdownPct: snapshot.max_drawdown_pct ?? 0,
    closed: snapshot.closed_ids.map(closed),
    filtered: snapshot.filtered_ids.map(closed),
    filteredNetCents: cents(snapshot.filtered_net),
    positions: snapshot.positions.map((position) => ({
      ...tradeView(position.trade),
      markPriceCents: priceCents(position.mark_price),
      unrealizedCents: cents(position.unrealized),
      notionalCents: cents(position.notional),
    })),
    assets: snapshot.assets.map((asset) => asset.asset),
    visibleAssets: snapshot.visible_assets,
    assetSeries: snapshot.assets.map((asset) => ({
      asset: asset.asset,
      ...statistics(asset.stats),
      values: asset.values.map(cents),
      change: { percent: asset.change_pct ?? null, flat: asset.flat },
    })),
    exposure: {
      longCents: cents(snapshot.exposure.long),
      shortCents: cents(snapshot.exposure.short),
      grossCents: cents(snapshot.exposure.gross),
      netCents: cents(snapshot.exposure.net),
      pairs: snapshot.exposure.pairs.map((pair) => ({
        instrument: pair.instrument,
        longCents: cents(pair.long),
        shortCents: cents(pair.short),
        grossCents: cents(pair.gross),
        netCents: cents(pair.net),
        share: pair.share_pct,
      })),
      assets: snapshot.exposure.assets.map((asset) => ({
        asset: asset.asset,
        notionalCents: cents(asset.notional),
        share: asset.share_pct,
      })),
    },
    movements,
    insights: {
      feesToGainsPct: snapshot.insights.fees_to_gains_pct ?? null,
      unrealizedSharePct: snapshot.insights.unrealized_share_pct ?? null,
      changeCents: cents(snapshot.insights.change),
    },
  };
}
export type PortfolioView = NonNullable<ReturnType<typeof portfolioView>>;

const moneyFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
});
export const money = (value: number) => moneyFormat.format(value / 100);
export const signedMoney = (value: number) => `${value > 0 ? "+" : ""}${money(value)}`;
const compactMoneyFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});
export const compactMoney = (value: number) => compactMoneyFormat.format(value / 100);
export const percent = (value: number) => `${value.toFixed(2)}%`;
export const quantity = (micros: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 }).format(micros / 1_000_000);
export const dayLabel = (date: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(date),
  );
export const fullDate = (date: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(date));
export const dateTime = (date: string) =>
  `${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format(new Date(date))} UTC`;

const noticeTime = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

/** What the toolbar says when positions are not valued at current Hyperliquid prices. */
export function priceNotice(prices: PortfolioView["prices"]) {
  if (!prices.stale) return null;
  return prices.source === "simulated"
    ? { badge: "Simulated prices", text: "Hyperliquid is unavailable. Showing simulated prices." }
    : {
        badge: "Delayed prices",
        text: `Hyperliquid is unavailable. Showing its prices from ${noticeTime.format(prices.asOfMs)} UTC.`,
      };
}
