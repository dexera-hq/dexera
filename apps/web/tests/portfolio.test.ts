import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  type DemoPortfolio,
  type DemoTrade,
  filterTrades,
  grossPnl,
  netPnl,
  parseDemoPortfolio,
  portfolioView,
  snapshotAt,
  tradeFees,
} from "../src/features/portfolio/model";

const fixture = () =>
  parseDemoPortfolio(
    JSON.parse(readFileSync(new URL("../public/demo/portfolio-v1.json", import.meta.url), "utf8")),
  );
const trade: DemoTrade = {
  id: "DEMO-001",
  asset: "BTC",
  side: "long",
  quantityMicros: 1_000_000,
  entryDate: "2026-10-02",
  entryPriceCents: 10_000,
  entryFeeCents: 100,
  exit: { date: "2026-10-03", priceCents: 11_000, feeCents: 100 },
  note: "Demo",
};
const small: DemoPortfolio = {
  version: 1,
  source: "demo",
  currency: "USD",
  initialBalanceCents: 100_000,
  points: [10_000, 10_000, 11_000].map((price, index) => ({
    date: `2026-10-0${index + 1}`,
    prices: { BTC: price, ETH: 1, SOL: 1 },
  })),
  trades: [trade],
};

test("entry fees leave cash immediately and a closed trade deducts both fees only once", () => {
  const entered = snapshotAt(small, small.points[1]!);
  const closed = snapshotAt(small, small.points[2]!);
  assert.equal(entered.equityCents, 99_900);
  assert.equal(entered.openFeesCents, 100);
  assert.equal(closed.equityCents, 100_800);
  assert.equal(closed.realizedCents, 800);
  assert.equal(closed.openFeesCents, 0);
  assert.equal(closed.equityCents - entered.equityCents, 900);
  assert.equal(tradeFees(trade), 200);
});

test("long and short P&L use position units, round ties symmetrically, and include fees in outcomes", () => {
  assert.equal(grossPnl(trade, 11_000), 1_000);
  assert.equal(grossPnl({ ...trade, side: "short" }, 10_000), 0);
  assert.equal(grossPnl({ ...trade, quantityMicros: 1 }, 9_999), 0);
  assert.equal(grossPnl({ ...trade, side: "short" }, 11_000), -1_000);
  assert.equal(netPnl({ ...trade, side: "short" }), -1_200);
  assert.equal(grossPnl({ ...trade, quantityMicros: 500_000 }, 10_001), 1);
  assert.equal(grossPnl({ ...trade, quantityMicros: 500_000 }, 9_999), -1);
  assert.equal(
    netPnl({ ...trade, exit: { date: "2026-10-03", priceCents: 10_100, feeCents: 100 } }),
    -100,
  );
});

test("every demo observation reconciles executions, paid fees, cash and marked positions independently", () => {
  const data = fixture();
  assert.equal(data.points.length, 61);
  for (const point of data.points) {
    let cash = data.initialBalanceCents;
    let unrealized = 0;
    for (const t of data.trades) {
      if (t.entryDate > point.date) continue;
      cash -= t.entryFeeCents;
      const price =
        t.exit && t.exit.date <= point.date ? t.exit.priceCents : point.prices[t.asset]!;
      const pnl =
        Math.round(((price - t.entryPriceCents) * t.quantityMicros) / 1_000_000) *
        (t.side === "long" ? 1 : -1);
      if (t.exit && t.exit.date <= point.date) cash += pnl - t.exit.feeCents;
      else unrealized += pnl;
    }
    const actual = snapshotAt(data, point);
    assert.equal(actual.cashCents, cash, point.date);
    assert.equal(actual.unrealizedCents, unrealized, point.date);
    assert.equal(actual.equityCents, cash + unrealized, point.date);
  }
});

test("periods share one end value, use exclusive opening boundaries, and compute peak drawdown", () => {
  const data = fixture();
  const all = portfolioView(data, "all")!;
  assert.equal(all.closed.length, 18);
  assert.equal(all.positions.length, 3);
  assert.ok(all.maxDrawdownPct < 0);
  assert.equal(portfolioView(small, "all")!.maxDrawdownPct, -0.1);
  const boundary: DemoPortfolio = {
    ...data,
    trades: [
      {
        ...trade,
        entryDate: data.points[29]!.date,
        entryPriceCents: data.points[29]!.prices.BTC!,
        exit: {
          date: data.points[30]!.date,
          priceCents: data.points[30]!.prices.BTC!,
          feeCents: 100,
        },
      },
    ],
  };
  assert.equal(portfolioView(boundary, "all")!.closed.length, 1);
  const atBoundary = portfolioView(boundary, "30d")!;
  assert.equal(atBoundary.closed.length, 0);
  assert.equal(atBoundary.realizedCents, 0);
  assert.equal(atBoundary.changeCents, 0);
  assert.notEqual(atBoundary.start.realizedCents, 0);

  for (const period of ["7d", "30d", "all"] as const) {
    const view = portfolioView(data, period)!;
    assert.equal(view.current.equityCents, all.current.equityCents);
    assert.equal(view.curve.length, period === "7d" ? 8 : period === "30d" ? 31 : 61);
    assert.ok(view.closed.every((t) => t.exit!.date > view.start.date));
    assert.equal(
      view.changeCents,
      view.realizedCents +
        view.current.unrealizedCents -
        view.start.unrealizedCents -
        view.current.openFeesCents +
        view.start.openFeesCents,
    );
    assert.equal(view.curve[0]!.drawdownPct, 0);
    assert.ok(view.maxDrawdownPct <= 0);
    for (const [index, point] of view.curve.entries()) {
      const peak = Math.max(...view.curve.slice(0, index + 1).map((p) => p.equityCents));
      assert.ok(Math.abs(point.drawdownPct - (point.equityCents / peak - 1) * 100) < 1e-12);
    }
    assert.equal(view.winRate, (view.wins / view.closed.length) * 100);
  }
});

test("zero records and flat, winning-only or losing-only histories never manufacture statistics", () => {
  assert.equal(portfolioView({ ...small, points: [], trades: [] }, "all"), null);
  const none = portfolioView({ ...small, trades: [] }, "all")!;
  assert.equal(none.winRate, null);
  assert.equal(none.averageWinCents, null);
  assert.equal(none.averageLossCents, null);
  assert.equal(none.maxDrawdownPct, 0);
  assert.equal(portfolioView(small, "all")!.winRate, 100);
  assert.equal(
    portfolioView({ ...small, trades: [{ ...trade, side: "short" }] }, "all")!.winRate,
    0,
  );
  const flat = portfolioView({ ...small, trades: [{ ...trade, entryFeeCents: 900 }] }, "all")!;
  assert.equal(flat.wins, 0);
  assert.equal(flat.losses, 0);
  assert.equal(flat.averageWinCents, null);
});

test("search, side and net outcome filters compose without changing portfolio totals", () => {
  const closed = portfolioView(fixture(), "all")!.closed;
  const found = filterTrades(closed, " btc ", "short", "losses");
  assert.ok(found.length > 0);
  assert.ok(found.every((t) => t.asset === "BTC" && t.side === "short" && netPnl(t) < 0));
  assert.equal(filterTrades(closed, "no such asset", "all", "all").length, 0);
  assert.equal(filterTrades(closed, "demo-001", "all", "all")[0]!.id, "DEMO-001");
  assert.equal(filterTrades(closed, "", "all", "all").length, 18);
});

test("the runtime boundary rejects bad provenance, duplicate records, invalid dates, unsafe amounts and gaps", () => {
  assert.deepEqual(parseDemoPortfolio(small), small);
  const invalid: unknown[] = [
    null,
    {},
    { ...small, source: "live" },
    { ...small, currency: "ETH" },
    { ...small, trades: [trade, trade] },
    { ...small, trades: [{ ...trade, quantityMicros: -1 }] },
    { ...small, trades: [{ ...trade, note: "x".repeat(401) }] },
    { ...small, trades: [{ ...trade, exit: { ...trade.exit, date: "2026-02-30" } }] },
    { ...small, trades: [{ ...trade, entryPriceCents: Number.NaN }] },
    { ...small, trades: [{ ...trade, entryPriceCents: 1 }] },
    { ...small, points: [small.points[0], small.points[2]] },
    { ...small, points: [] },
    { ...small, trades: [{ ...trade, entryFeeCents: 1_000_000 }] },
  ];
  for (const item of invalid) assert.throws(() => parseDemoPortfolio(item));
});

test("a bounded asset catalog accepts new fully marked assets and rejects missing or changing marks", () => {
  const expanded: DemoPortfolio = {
    ...small,
    points: small.points.map((point, index) => ({
      ...point,
      prices: { ...point.prices, AVAX: index === 2 ? 2200 : 2000 },
    })),
    trades: [
      ...small.trades,
      {
        ...trade,
        id: "DEMO-002",
        asset: "AVAX",
        entryPriceCents: 2000,
        exit: { ...trade.exit!, priceCents: 2200 },
      },
    ],
  };
  assert.equal(parseDemoPortfolio(expanded).trades.length, 2);
  const view = portfolioView(expanded, "all")!;
  assert.deepEqual(view.assets, ["AVAX", "BTC", "ETH", "SOL"]);
  assert.equal(view.realizedCents, 800);
  for (const invalid of [
    { ...expanded, trades: [...expanded.trades, { ...trade, id: "DEMO-003", asset: "UNKNOWN" }] },
    {
      ...expanded,
      points: expanded.points.map((p, i) =>
        i === 1 ? { ...p, prices: { BTC: 10000, ETH: 1, SOL: 1 } } : p,
      ),
    },
    {
      ...expanded,
      points: expanded.points.map((p) => ({ ...p, prices: { ...p.prices, "BAD-NAME": 1 } })),
    },
    {
      ...expanded,
      points: expanded.points.map((p) => ({ ...p, prices: { ...p.prices, AVAX: 0 } })),
    },
    {
      ...expanded,
      points: expanded.points.map((p) => ({
        ...p,
        prices: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`A${i}`, 1])),
      })),
    },
  ])
    assert.throws(() => parseDemoPortfolio(invalid));
});
