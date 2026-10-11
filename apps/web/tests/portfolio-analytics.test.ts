import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  assetCurves,
  exposure,
  pnlMovements,
  tradeStats,
} from "../src/features/portfolio/analytics";
import { type DemoTrade, parseDemoPortfolio, portfolioView } from "../src/features/portfolio/model";

const data = parseDemoPortfolio(
  JSON.parse(readFileSync(new URL("../public/demo/portfolio-v1.json", import.meta.url), "utf8")),
);
const trade: DemoTrade = {
  id: "DEMO-001",
  asset: "BTC",
  side: "long",
  quantityMicros: 1_000_000,
  entryPriceCents: 10_000,
  entryDate: "2026-10-02",
  entryFeeCents: 100,
  exit: { priceCents: 11_000, date: "2026-10-04", feeCents: 100 },
  note: "",
};

test("profit factor and payoff use net results, including a gross win turned into a loss by fees", () => {
  const smallGain = { ...trade, exit: { ...trade.exit!, priceCents: 10_100 } };
  const loss = { ...trade, side: "short" as const };
  const stats = tradeStats([trade, smallGain, loss, { ...trade, exit: null }]);
  assert.equal(stats.count, 3);
  assert.equal(stats.winningCents, 800);
  assert.equal(stats.losingCents, -1300);
  assert.equal(stats.profitFactor, 800 / 1300);
  assert.equal(stats.payoff, 800 / 650);
  assert.equal(stats.averageCents, -167);
  assert.equal(stats.holdingDays, 2);
  assert.equal(stats.bestCents, 800);
  assert.equal(stats.worstCents, -1200);
  const bridge = pnlMovements([trade, smallGain, loss]);
  assert.deepEqual(
    bridge.map((item) => item.value),
    [1100, -1000, -600, -500],
  );
  assert.equal(bridge[0]!.trades.length, 2);
  assert.equal(bridge[1]!.trades.length, 1);
});

test("waterfall and daily asset curves reconcile to each selected period", () => {
  for (const period of ["7d", "30d", "all"] as const) {
    const view = portfolioView(data, period)!;
    const bridge = pnlMovements(view.closed);
    assert.equal(
      bridge.slice(0, 3).reduce((sum, item) => sum + item.value, 0),
      view.realizedCents,
    );
    assert.equal(bridge[3]!.value, view.realizedCents);
    assert.equal(bridge[1]!.from, bridge[0]!.to);
    assert.equal(bridge[2]!.from, bridge[1]!.to);
    assert.equal(bridge[2]!.to, bridge[3]!.to);
    const curves = assetCurves(view);
    for (const [index, point] of view.curve.entries()) {
      assert.equal(
        curves.reduce((sum, asset) => sum + asset.values[index]!, 0),
        point.realizedCents - view.start.realizedCents,
      );
    }
    assert.ok(curves.every((asset) => asset.values[0] === 0));
  }
});

test("notional exposure preserves both legs of a hedge and never treats it as invested equity", () => {
  const view = portfolioView(data, "all")!;
  const position = view.positions[0]!;
  const hedged = {
    ...view,
    positions: [
      { ...position, side: "long" as const, notionalCents: 12345 },
      { ...position, side: "short" as const, notionalCents: 12345 },
    ],
  };
  const result = exposure(hedged);
  assert.equal(result.longCents, 12345);
  assert.equal(result.shortCents, 12345);
  assert.equal(result.netCents, 0);
  assert.equal(result.grossCents, 24690);
  assert.equal(result.assets.find((asset) => asset.asset === position.asset)!.share, 100);
  const current = exposure(view);
  assert.equal(
    current.assets.reduce((sum, asset) => sum + asset.notionalCents, 0),
    current.grossCents,
  );
  assert.equal(exposure(portfolioView(data, "7d")!).grossCents, current.grossCents);
});

test("empty, flat, winners-only and losers-only samples keep undefined ratios explicit", () => {
  const empty = tradeStats([]);
  assert.equal(empty.profitFactor, null);
  assert.equal(empty.averageCents, null);
  assert.equal(empty.holdingDays, null);
  assert.equal(empty.bestCents, null);
  assert.equal(tradeStats([trade]).profitFactor, null);
  const losers = tradeStats([{ ...trade, side: "short" }]);
  assert.equal(losers.profitFactor, 0);
  assert.equal(losers.payoff, null);
  const flat = tradeStats([{ ...trade, entryFeeCents: 900 }]);
  assert.equal(flat.averageCents, 0);
  assert.equal(flat.profitFactor, null);
  assert.equal(flat.payoff, null);
  const noPositions = exposure({ ...portfolioView(data, "all")!, positions: [] });
  assert.equal(noPositions.grossCents, 0);
  assert.ok(noPositions.assets.every((asset) => asset.share === 0));
});

test("asset selection caps at eight and retains large losses; flat excludes a round trip", async () => {
  const { visibleAssets, recentAssetChange, assetDomain } = await import(
    "../src/features/portfolio/asset-performance-data"
  );
  const sample = assetCurves(portfolioView(data, "all")!)[0]!;
  const series = Array.from({ length: 10 }, (_, index) => ({
    ...sample,
    asset: `ASSET${index}`,
    realizedCents: index === 9 ? -100_000 : index * 100,
  }));
  const selected = visibleAssets(series, null);
  assert.equal(selected.length, 8);
  assert.equal(selected[0], "ASSET9");
  assert.ok(!selected.includes("ASSET0"));
  assert.deepEqual(visibleAssets(series, ["ASSET0", "ASSET0", "MISSING", "ASSET1"]), [
    "ASSET0",
    "ASSET1",
  ]);
  assert.equal(
    visibleAssets(
      series,
      series.map((s) => s.asset),
    ).length,
    8,
  );
  assert.deepEqual(recentAssetChange([0, 100, 0]), { cents: 0, flat: false, days: 2 });
  assert.deepEqual(recentAssetChange([100, 0, 0, 0, 0, 0, 0, 0, 0]), {
    cents: 0,
    flat: true,
    days: 7,
  });
  assert.deepEqual(recentAssetChange([0, -100, -300]), { cents: -300, flat: false, days: 2 });
  assert.ok(assetDomain([0, -300]).low <= -300);
  assert.ok(assetDomain([0, 0]).high > assetDomain([0, 0]).low);
});
