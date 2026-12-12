import type {
  PortfolioMovement,
  PortfolioOutcome,
  PortfolioPeriod,
  PortfolioPoint,
  PortfolioSide,
  PortfolioSnapshot,
  PortfolioStatistics,
  PortfolioTrade,
} from "@dexera/api-client";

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
const optionalPrice = (value: string | null | undefined) =>
  value == null ? null : priceCents(value);

function tradeView(trade: PortfolioTrade) {
  return {
    id: trade.id,
    replay: trade.replay_ref,
    asset: trade.asset,
    side: trade.side,
    quantityMicros: units(trade.quantity, 6),
    openedAt: trade.opened_at_ms == null ? null : instant(trade.opened_at_ms),
    entryPriceCents: optionalPrice(trade.entry_price),
    closedAt: instant(trade.closed_at_ms),
    exitPriceCents: priceCents(trade.exit_price),
    grossCents: optionalCents(trade.gross_pnl),
    feesCents: optionalCents(trade.fees),
    fundingCents: optionalCents(trade.funding),
    netCents: optionalCents(trade.net_pnl),
    liquidated: trade.liquidated,
  };
}
export type Trade = ReturnType<typeof tradeView>;

const pointView = (point: PortfolioPoint) => ({
  date: instant(point.at_ms).slice(0, 10),
  atMs: point.at_ms,
  equityCents: cents(point.equity),
  pnlCents: cents(point.pnl),
  realizedCents: optionalCents(point.realized),
  drawdownPct: point.drawdown_pct ?? null,
});

function statistics(value: PortfolioStatistics) {
  return {
    count: value.count,
    wins: value.wins,
    losses: value.losses,
    winRate: value.win_rate ?? null,
    realizedCents: cents(value.realized),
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
const movementView = (movement: PortfolioMovement) => ({
  kind: movement.kind,
  value: cents(movement.value),
  from: cents(movement.from),
  to: cents(movement.to),
  entries: movement.entries.map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    value: cents(entry.value),
  })),
});

/** Trade history has its own time range, even when the wallets have no common equity point. */
export function tradeHistory(snapshot: PortfolioSnapshot) {
  const trades = new Map(snapshot.trades.map((trade) => [trade.id, tradeView(trade)]));
  const listed = (id: string) => {
    const trade = trades.get(id);
    if (!trade) throw new Error("Unknown portfolio trade");
    return trade;
  };
  const stats = snapshot.stats ? statistics(snapshot.stats) : null;
  return {
    period: snapshot.period,
    included: snapshot.wallets.included,
    stats,
    closed: snapshot.closed_ids.map(listed),
    closedCount: snapshot.closed_count,
    matchingCount: snapshot.matching_count,
    offset: snapshot.trade_offset,
    filtered: snapshot.filtered_ids.map(listed),
    filteredNetCents: cents(snapshot.filtered_net),
  };
}
export type TradeHistory = ReturnType<typeof tradeHistory>;

/** One atomic projection of a validated API snapshot. No financial values are recomputed. */
export function portfolioView(snapshot: PortfolioSnapshot, history = tradeHistory(snapshot)) {
  const curve = snapshot.curve.map(pointView);
  const start = curve[0];
  const current = curve.at(-1);
  if (!start || !current) return null;
  if (
    snapshot.assets.some((asset) => asset.values.length !== curve.length) ||
    snapshot.movements[0]?.kind !== "start" ||
    snapshot.movements.at(-1)?.kind !== "end"
  )
    throw new Error("Inconsistent portfolio snapshot");
  const { wallets } = snapshot;
  return {
    source: snapshot.source,
    observedAtMs: snapshot.observed_at_ms,
    ...history,
    start,
    current,
    curve,
    /** Absent when money came or went, which is no result. */
    changePct: snapshot.equity_change_pct ?? null,
    maxDrawdownPct: snapshot.max_drawdown_pct ?? null,
    feesToGainsPct: snapshot.fees_to_gains_pct ?? null,
    positions: snapshot.positions.map((position) => ({
      id: position.id,
      asset: position.asset,
      side: position.side,
      quantityMicros: units(position.quantity, 6),
      entryPriceCents: optionalPrice(position.entry_price),
      markPriceCents: priceCents(position.mark_price),
      unrealizedCents: cents(position.unrealized),
      notionalCents: cents(position.notional),
    })),
    assets: snapshot.assets.map((asset) => ({
      asset: asset.asset,
      ...statistics(asset.stats),
      values: asset.values.map(cents),
      flat: asset.flat,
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
    },
    movements: snapshot.movements.map(movementView),
    wallets: {
      included: wallets.included,
      unread: wallets.unread,
      covered: wallets.covered,
      tradesFromMs: wallets.trades_from_ms ?? null,
      partialTrades: wallets.partial_trades,
      tradesCut: wallets.trades_cut,
      transfersCents: optionalCents(wallets.transfers),
      differenceCents: optionalCents(wallets.difference),
      positionDifferences: wallets.position_differences ?? null,
      vaultsCents: optionalCents(wallets.vaults),
      subAccounts: wallets.sub_accounts ?? null,
      balances: wallets.balances.map((balance) => ({
        token: balance.token,
        total: balance.total.replace(/\.?0+$/, ""),
        valueCents: optionalCents(balance.value),
      })),
    },
  };
}
export type PortfolioView = NonNullable<ReturnType<typeof portfolioView>>;
export type Movement = PortfolioView["movements"][number];
export type Contribution = Movement["entries"][number];
export type Wallets = PortfolioView["wallets"];

const moneyFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
});
export const money = (value: number) => moneyFormat.format(value / 100);
export const signedMoney = (value: number) => `${value > 0 ? "+" : ""}${money(value)}`;
/** A price with the digits it needs: two from $1,000, more for cheaper assets. */
export function priceText(value: number) {
  const price = value / 100;
  const size = Math.abs(price);
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    ...(size >= 1 || size === 0
      ? { maximumFractionDigits: size >= 1_000 ? 2 : 4 }
      : { maximumFractionDigits: 8 }),
  }).format(price);
}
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
export const fullDate = (date: string | number) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(date));
export const dateTime = (date: string) =>
  `${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format(new Date(date))} UTC`;
