import type { PortfolioView } from "./analytics";
import { type DemoPoint, type DemoPortfolio, type DemoTrade, dayLabel, grossPnl } from "./model";

export type EquityContributor = {
  id: string;
  label: string;
  detail: string;
  value: number;
  trade?: DemoTrade;
};
export type EquityMovement = {
  key: "start" | "gains" | "losses" | "unrealized" | "fees" | "end";
  label: string;
  description: string;
  value: number;
  from: number;
  to: number;
  total: boolean;
  entries: EquityContributor[];
};

/** Keep the observed bridge prominent; rounded ticks do not expand the cropped domain. */
export function equityDomain(movements: readonly EquityMovement[], equity: number) {
  const levels = movements.flatMap((item) => (item.total ? [item.to] : [item.from, item.to]));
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

function latentAt(trade: DemoTrade, point: DemoPoint) {
  return trade.entryDate <= point.date && (!trade.exit || trade.exit.date > point.date)
    ? grossPnl(trade, point.prices[trade.asset]!)
    : 0;
}

/** Public demo projection only. Fees belong to their payment dates, not their trade's exit. */
export function equityMovements(data: DemoPortfolio, view: PortfolioView): EquityMovement[] {
  const start = data.points.find((point) => point.date === view.start.date)!;
  const end = data.points.find((point) => point.date === view.current.date)!;
  const inPeriod = (date: string) => date > start.date && date <= end.date;
  const realized = view.closed.map((trade) => ({
    id: trade.id,
    label: trade.asset,
    detail: `Closed ${dayLabel(trade.exit!.date)} · ${trade.id}`,
    value: grossPnl(trade, trade.exit!.priceCents),
    trade,
  }));
  const unrealized = data.trades
    .map((trade) => ({
      id: trade.id,
      label: trade.asset,
      detail:
        trade.exit && trade.exit.date <= end.date
          ? `Opening P&L released on close · ${trade.id}`
          : `Change in open P&L · ${trade.id}`,
      value: latentAt(trade, end) - latentAt(trade, start),
      trade,
    }))
    .filter((entry) => entry.value !== 0);
  const fees = data.trades.flatMap((trade) => {
    const entryPaid = inPeriod(trade.entryDate) ? trade.entryFeeCents : 0;
    const exitPaid = trade.exit && inPeriod(trade.exit.date) ? trade.exit.feeCents : 0;
    return entryPaid + exitPaid
      ? [
          {
            id: trade.id,
            label: trade.asset,
            detail: `${entryPaid && exitPaid ? "Entry + exit fees" : entryPaid ? "Entry fee" : "Exit fee"} · ${trade.id}`,
            value: -(entryPaid + exitPaid),
            trade,
          },
        ]
      : [];
  });
  const total = (key: "start" | "end", point: PortfolioView["start"]): EquityMovement => ({
    key,
    label: key === "start" ? "Starting equity" : "Ending equity",
    description: `Cash balance plus open P&L on ${dayLabel(point.date)}.`,
    value: point.equityCents,
    from: 0,
    to: point.equityCents,
    total: true,
    entries: [
      {
        id: "cash",
        label: "Cash balance",
        detail: "After realized P&L and paid fees",
        value: point.cashCents,
      },
      {
        id: "latent",
        label: "Open P&L",
        detail: "Marked value of open positions",
        value: point.unrealizedCents,
      },
    ],
  });
  let level = view.start.equityCents;
  const movement = (
    key: EquityMovement["key"],
    label: string,
    description: string,
    entries: EquityContributor[],
  ): EquityMovement => {
    const value = entries.reduce((sum, entry) => sum + entry.value, 0);
    const from = level;
    level += value;
    return { key, label, description, value, from, to: level, total: false, entries };
  };
  return [
    total("start", view.start),
    movement(
      "gains",
      "Realized gains",
      "Gross gains from trades closed in this period, before fees.",
      realized.filter((entry) => entry.value > 0),
    ),
    movement(
      "unrealized",
      "Unrealized change",
      "Ending minus opening P&L. Closing a position releases its opening P&L here.",
      unrealized,
    ),
    movement(
      "losses",
      "Realized losses",
      "Gross losses from trades closed in this period, before fees.",
      realized.filter((entry) => entry.value < 0),
    ),
    movement(
      "fees",
      "Trading fees",
      "Entry and exit fees paid in this period, including open positions.",
      fees,
    ),
    total("end", view.current),
  ];
}

/** Period fees include open trades; latent contribution is meaningful as a share of net growth. */
export function equityInsights(movements: readonly EquityMovement[]) {
  const value = (key: EquityMovement["key"]) => movements.find((item) => item.key === key)!.value;
  const gains = value("gains");
  const change = value("end") - value("start");
  return {
    feesToGainsPct: gains > 0 ? (Math.abs(value("fees")) / gains) * 100 : null,
    unrealizedSharePct: change > 0 ? (value("unrealized") / change) * 100 : null,
    changeCents: change,
  };
}
