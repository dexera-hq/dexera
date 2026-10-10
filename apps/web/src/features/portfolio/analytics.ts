import { ASSETS, type DemoTrade, grossPnl, netPnl, type portfolioView, tradeFees } from "./model";

export type PortfolioView = NonNullable<ReturnType<typeof portfolioView>>;
export type BreakdownDimension = "asset" | "side";

export function tradeStats(trades: DemoTrade[]) {
  const closed = trades.filter((trade) => trade.exit);
  const results = closed.map(netPnl);
  const wins = results.filter((value) => value > 0);
  const losses = results.filter((value) => value < 0);
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const winningCents = sum(wins);
  const losingCents = sum(losses);
  const realizedCents = sum(results);
  const gross = closed.map((trade) => grossPnl(trade, trade.exit!.priceCents));
  return {
    count: closed.length,
    winningCents,
    losingCents,
    realizedCents,
    grossWinsCents: sum(gross.filter((value) => value > 0)),
    grossLossesCents: sum(gross.filter((value) => value < 0)),
    feesCents: sum(closed.map(tradeFees)),
    profitFactor: losses.length ? winningCents / Math.abs(losingCents) : null,
    averageCents: closed.length ? Math.round(realizedCents / closed.length) : null,
    payoff:
      wins.length && losses.length
        ? winningCents / wins.length / Math.abs(losingCents / losses.length)
        : null,
    holdingDays: closed.length
      ? sum(
          closed.map(
            (trade) => (Date.parse(trade.exit!.date) - Date.parse(trade.entryDate)) / 86_400_000,
          ),
        ) / closed.length
      : null,
    bestCents: results.length ? Math.max(...results) : null,
    worstCents: results.length ? Math.min(...results) : null,
  };
}

export function pnlMovements(trades: DemoTrade[]) {
  const stats = tradeStats(trades);
  const gross = stats.grossWinsCents + stats.grossLossesCents;
  return [
    {
      key: "profits",
      label: "Gross profits",
      value: stats.grossWinsCents,
      from: 0,
      to: stats.grossWinsCents,
      trades: trades.filter((trade) => trade.exit && grossPnl(trade, trade.exit.priceCents) > 0),
    },
    {
      key: "losses",
      label: "Gross losses",
      value: stats.grossLossesCents,
      from: stats.grossWinsCents,
      to: gross,
      trades: trades.filter((trade) => trade.exit && grossPnl(trade, trade.exit.priceCents) < 0),
    },
    {
      key: "fees",
      label: "Fees",
      value: -stats.feesCents,
      from: gross,
      to: stats.realizedCents,
      trades: trades.filter((trade) => trade.exit && tradeFees(trade) > 0),
    },
    {
      key: "net",
      label: "Net P&L",
      value: stats.realizedCents,
      from: 0,
      to: stats.realizedCents,
      trades: trades.filter((trade) => trade.exit),
    },
  ];
}

export function resultBreakdown(trades: DemoTrade[], dimension: BreakdownDimension) {
  const groups = dimension === "asset" ? ASSETS : (["long", "short"] as const);
  return groups.map((key) => {
    const matching = trades.filter((trade) => trade[dimension] === key);
    const stats = tradeStats(matching);
    return {
      key,
      label: key === "long" ? "Long" : key === "short" ? "Short" : key,
      ...stats,
      winRate: stats.count
        ? (matching.filter((trade) => trade.exit && netPnl(trade) > 0).length / stats.count) * 100
        : null,
    };
  });
}

export function assetCurves(view: PortfolioView) {
  return ASSETS.map((asset) => {
    const trades = view.closed.filter((trade) => trade.asset === asset);
    return {
      asset,
      ...tradeStats(trades),
      values: view.curve.map((point) =>
        trades
          .filter((trade) => trade.exit!.date <= point.date)
          .reduce((sum, trade) => sum + netPnl(trade), 0),
      ),
    };
  });
}

export function exposure(view: PortfolioView) {
  const longCents = view.positions
    .filter((position) => position.side === "long")
    .reduce((sum, position) => sum + position.notionalCents, 0);
  const shortCents = view.positions
    .filter((position) => position.side === "short")
    .reduce((sum, position) => sum + position.notionalCents, 0);
  const grossCents = longCents + shortCents;
  return {
    longCents,
    shortCents,
    grossCents,
    netCents: longCents - shortCents,
    assets: ASSETS.map((asset) => {
      const notionalCents = view.positions
        .filter((position) => position.asset === asset)
        .reduce((sum, position) => sum + position.notionalCents, 0);
      return { asset, notionalCents, share: grossCents ? (notionalCents / grossCents) * 100 : 0 };
    }),
  };
}
