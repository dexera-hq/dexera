import type {
  InstrumentId,
  WalletHoldingsSnapshot,
  WalletId,
  WalletMarginHealth,
  WalletOpenOrder,
  WalletPosition,
} from "@dexera/api-client";
import type { PriceLine } from "@/components/chart/types";
import { formatPrice } from "@/lib/market-format";

const usdFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const signedUsdFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});

/** Parses a decimal wire string (`PortfolioAmount`, `PortfolioPrice`, `PortfolioQuantity`). */
export function parseDecimal(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** Formats a USD amount (`$12,450.00`, or `+$342.10` / `-$88.50` when signed). */
export function formatUsd(raw: string | number, { signed = false } = {}): string {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value)) return "—";
  const normalized = Object.is(value, -0) ? 0 : value;
  return (signed ? signedUsdFormat : usdFormat).format(normalized);
}

/** Formats a wire price string at the market's precision (or auto decimals when unknown). */
export function formatWirePrice(raw: string | null | undefined, decimals?: number): string {
  const value = parseDecimal(raw);
  if (value === null) return "—";
  if (decimals !== undefined) return formatPrice(value, decimals);
  const abs = Math.abs(value);
  const auto = abs >= 1_000 ? 2 : abs >= 1 ? 4 : 6;
  return formatPrice(value, auto);
}

/** Trims insignificant trailing zeroes from a decimal quantity string (`0.2500` -> `0.25`). */
export function formatQuantity(raw: string): string {
  if (!raw.includes(".")) return raw;
  const trimmed = raw.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
  return trimmed || "0";
}

/** Formats return on equity in percent (`+12.5%`, `-4.2%`). */
export function formatRoe(roePct: number): string {
  if (!Number.isFinite(roePct)) return "—";
  const sign = roePct > 0 ? "+" : "";
  return `${sign}${roePct.toFixed(1)}%`;
}

/** Formats integer leverage (`10x`) or returns `null` when unavailable. */
export function formatLeverage(leverage: number | null | undefined): string | null {
  return typeof leverage === "number" && leverage > 0 ? `${leverage}x` : null;
}

/** Formats an account leverage multiple (`2.45x`). */
export function formatAccountLeverage(leverage: number | null | undefined): string {
  if (typeof leverage !== "number" || !Number.isFinite(leverage) || leverage < 0) return "—";
  return `${leverage.toFixed(2)}x`;
}

/** Human-readable badge label for an open order (`TP Sell`, `SL Buy`, `Limit Buy`). */
export function orderBadgeLabel(order: WalletOpenOrder): string {
  const side = order.side === "buy" ? "Buy" : "Sell";
  switch (order.kind) {
    case "take_profit":
      return `TP ${side}`;
    case "stop":
      return `SL ${side}`;
    case "limit":
      return `Limit ${side}`;
  }
}

/** Compact chart tag prefix for an open order (`TP`, `SL`, `Limit Buy`, `Limit Sell`). */
function orderChartTag(order: WalletOpenOrder): string {
  switch (order.kind) {
    case "take_profit":
      return "TP";
    case "stop":
      return "SL";
    case "limit":
      return order.side === "buy" ? "Limit Buy" : "Limit Sell";
  }
}

export type MarginHealthTone = "neutral" | "success" | "warning" | "danger";

/** Severity tone for the margin-used ratio (`< 50%` healthy, `50–75%` watch, `>= 75%` high). */
export function marginTone(ratioPct: number | null): MarginHealthTone {
  if (ratioPct === null || !Number.isFinite(ratioPct)) return "neutral";
  if (ratioPct >= 75) return "danger";
  if (ratioPct >= 50) return "warning";
  return "success";
}

/** Aggregated perpetual margin health across one or more linked wallets. */
export type MarginOverview = {
  accountValue: number;
  marginUsed: number;
  totalNotional: number;
  withdrawable: number;
  marginRatioPct: number | null;
  accountLeverage: number | null;
  asOfMs: number | null;
};

/** Sums margin metrics across the selected wallets and computes overall ratio and leverage. */
export function aggregateMargin(wallets: readonly WalletMarginHealth[]): MarginOverview | null {
  if (wallets.length === 0) return null;
  let accountValue = 0;
  let marginUsed = 0;
  let totalNotional = 0;
  let withdrawable = 0;
  let asOfMs: number | null = null;
  for (const wallet of wallets) {
    accountValue += parseDecimal(wallet.account_value) ?? 0;
    marginUsed += parseDecimal(wallet.margin_used) ?? 0;
    totalNotional += parseDecimal(wallet.total_notional) ?? 0;
    withdrawable += parseDecimal(wallet.withdrawable) ?? 0;
    asOfMs = asOfMs === null ? wallet.as_of_ms : Math.max(asOfMs, wallet.as_of_ms);
  }
  const marginRatioPct = accountValue > 0 ? (marginUsed / accountValue) * 100 : null;
  const accountLeverage = accountValue > 0 ? totalNotional / accountValue : null;
  return {
    accountValue,
    marginUsed,
    totalNotional,
    withdrawable,
    marginRatioPct,
    accountLeverage,
    asOfMs,
  };
}

/** Filters a holdings snapshot to one wallet, or keeps every wallet when `walletId` is null. */
export function filterHoldings(
  snapshot: WalletHoldingsSnapshot | null,
  walletId: WalletId | null,
): {
  wallets: readonly WalletMarginHealth[];
  positions: readonly WalletPosition[];
  orders: readonly WalletOpenOrder[];
} {
  if (!snapshot) return { wallets: [], positions: [], orders: [] };
  if (walletId === null) {
    return {
      wallets: snapshot.wallets,
      positions: snapshot.positions,
      orders: snapshot.orders,
    };
  }
  return {
    wallets: snapshot.wallets.filter((item) => item.wallet_id === walletId),
    positions: snapshot.positions.filter((item) => item.wallet_id === walletId),
    orders: snapshot.orders.filter((item) => item.wallet_id === walletId),
  };
}

/**
 * Builds horizontal chart overlay lines (Entry, Liquidation and resting/trigger Orders) for
 * `instrumentId` from stored wallet holdings.
 */
export function priceLinesFor(
  instrumentId: InstrumentId,
  positions: readonly WalletPosition[],
  orders: readonly WalletOpenOrder[],
): PriceLine[] {
  const lines: PriceLine[] = [];

  for (const position of positions) {
    if (position.market !== instrumentId) continue;
    const entry = parseDecimal(position.entry_price);
    if (entry !== null && entry > 0) {
      const side = position.side === "long" ? "Long" : "Short";
      const lev = formatLeverage(position.leverage);
      const pnl = formatUsd(position.unrealized_pnl, { signed: true });
      const prefix = lev ? `${side} ${lev}` : side;
      lines.push({
        id: `pos-entry:${position.wallet_id}:${position.market}`,
        price: entry,
        label: `${prefix} · ${pnl}`,
        tone: position.side === "long" ? "up" : "down",
        dashed: false,
      });
    }
    const liq = parseDecimal(position.liquidation_price);
    if (liq !== null && liq > 0) {
      lines.push({
        id: `pos-liq:${position.wallet_id}:${position.market}`,
        price: liq,
        label: "Liq.",
        tone: "warning",
        dashed: true,
      });
    }
  }

  for (const order of orders) {
    if (order.market !== instrumentId) continue;
    const trigger = parseDecimal(order.trigger_price);
    const limit = parseDecimal(order.price);
    const level = trigger !== null && trigger > 0 ? trigger : limit;
    if (level === null || level <= 0) continue;
    const tone =
      order.kind === "take_profit"
        ? "up"
        : order.kind === "stop"
          ? "down"
          : order.side === "buy"
            ? "up"
            : "down";
    lines.push({
      id: `ord:${order.wallet_id}:${order.id}`,
      price: level,
      label: `${orderChartTag(order)} · ${formatQuantity(order.quantity)}`,
      tone,
      dashed: true,
    });
  }

  return lines;
}
