import type { PortfolioContributionKind, PortfolioMovementKind } from "@dexera/api-client";
import type { Contribution, Movement } from "./model";

/** What each movement is called, under its bar, under a narrow one, and what it means. */
export const MOVEMENTS: Record<
  PortfolioMovementKind,
  { label: string; bar: string; narrow: string; description: string }
> = {
  start: {
    label: "Starting equity",
    bar: "Start",
    narrow: "Start",
    description: "Account value at the start of the period.",
  },
  transfers: {
    label: "Transfers",
    bar: "Transfers",
    narrow: "In/out",
    description: "Deposits and transfers in, less withdrawals. Never profit.",
  },
  gains: {
    label: "Realized gains",
    bar: "Gains",
    narrow: "Gains",
    description: "Gross gains from trades closed in this period, before fees.",
  },
  losses: {
    label: "Realized losses",
    bar: "Losses",
    narrow: "Losses",
    description: "Gross losses from trades closed in this period, before fees.",
  },
  funding: {
    label: "Funding",
    bar: "Funding",
    narrow: "Fund.",
    description: "Funding received less funding paid in this period.",
  },
  fees: {
    label: "Trading fees",
    bar: "Fees",
    narrow: "Fees",
    description: "Entry and exit fees paid in this period, including open positions.",
  },
  other: {
    label: "Open P&L and other",
    bar: "Other",
    narrow: "Other",
    description: "Open P&L, spot prices, vaults and anything not read.",
  },
  end: {
    label: "Ending equity",
    bar: "End",
    narrow: "End",
    description: "Account value at the end of the period.",
  },
};

/** What each line of a movement is called; a market goes by its own name. */
const CONTRIBUTIONS: Record<PortfolioContributionKind, { label: string | null; detail: string }> = {
  account: { label: "Account value", detail: "As Hyperliquid reports it" },
  transfers: { label: "Transfers", detail: "Deposits less withdrawals" },
  market: { label: null, detail: "All trades of the period" },
  remainder: { label: "Everything else", detail: "Not explained by the other movements" },
};

export const contribution = ({ kind, id }: Contribution) => ({
  label: CONTRIBUTIONS[kind].label ?? id,
  detail: CONTRIBUTIONS[kind].detail,
});

/** A balance the bridge stands on, rather than something that moved it. */
export const isTotal = ({ kind }: Pick<Movement, "kind">) => kind === "start" || kind === "end";

/** Balances, and money that came or went, are neither gains nor losses. */
export const isNeutral = (item: Pick<Movement, "kind">) =>
  isTotal(item) || item.kind === "transfers";

/** The movements that are told market by market. */
export const byMarket = ({ kind }: Pick<Movement, "kind">) =>
  kind === "gains" || kind === "losses" || kind === "funding" || kind === "fees";

/** Keep the observed bridge prominent; rounded ticks do not expand the cropped domain. */
export function equityDomain(movements: readonly Movement[], equity: number) {
  const levels = movements.flatMap((item) => (isTotal(item) ? [item.to] : [item.from, item.to]));
  const low = Math.min(...levels);
  const high = Math.max(...levels);
  const padding = Math.max(100, (high - low) * 0.06, high === low ? Math.abs(equity) * 0.005 : 0);
  const min = low >= 0 ? Math.max(0, low - padding) : low - padding;
  const max = high + padding;
  const rough = (max - min) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((value) => value * magnitude >= rough)! * magnitude;
  const first = Math.ceil(min / step) * step;
  const ticks = Array.from(
    { length: Math.floor((max - first) / step) + 1 },
    (_, index) => first + index * step,
  );
  return { min, max, ticks };
}
