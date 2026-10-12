import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { assetCurves, exposure, tradeStats } from "../src/features/portfolio/analytics";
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
});

test("daily asset curves reconcile to each selected period", () => {
  for (const period of ["7d", "30d", "all"] as const) {
    const view = portfolioView(data, period)!;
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

test("asset membership uses closed-trade counts, alphabetical ties and only eligible assets", async () => {
  const { visibleAssets } = await import("../src/features/portfolio/asset-performance-data");
  const sample = assetCurves(portfolioView(data, "all")!)[0]!;
  const series = Array.from({ length: 10 }, (_, index) => ({
    ...sample,
    asset: `ASSET${index}`,
    count: index === 0 ? 0 : index === 9 ? 1 : index,
    realizedCents: index === 9 ? -100_000 : index * 100,
  }));
  const selected = visibleAssets(series);
  assert.equal(selected.length, 8);
  assert.equal(selected[0], "ASSET8");
  assert.ok(!selected.includes("ASSET0"));
  assert.ok(!selected.includes("ASSET9"));
  assert.deepEqual(
    visibleAssets([
      { ...sample, asset: "Z", count: 2 },
      { ...sample, asset: "A", count: 2 },
    ]),
    ["A", "Z"],
  );
  for (const count of [4, 7]) assert.equal(visibleAssets(series.slice(1, count + 1)).length, count);
  assert.deepEqual(visibleAssets(series.map((s) => ({ ...s, count: 0 }))), []);
  assert.equal(visibleAssets(assetCurves(portfolioView(data, "7d")!)).length, 7);
  assert.equal(visibleAssets(assetCurves(portfolioView(data, "30d")!)).length, 8);
});

test("asset change spans the entire selected window and distinguishes flat from a round trip", async () => {
  const { assetChange, assetDomain } = await import(
    "../src/features/portfolio/asset-performance-data"
  );
  assert.deepEqual(assetChange([0, 100, 0], 100), { percent: -100, flat: false });
  assert.deepEqual(assetChange([0, 100, 100, 100, 100, 100, 100, 100, 100], 50), {
    percent: 100,
    flat: false,
  });
  assert.deepEqual(assetChange([0, 0, 0], 100), { percent: -100, flat: true });
  assert.deepEqual(assetChange([0, -100, -300], -600), { percent: 50, flat: false });
  assert.equal(assetChange([0, 100], 0).percent, null);
  assert.equal(assetChange([0, 100], null).percent, null);
  assert.ok(assetDomain([0, -300]).low <= -300);
  assert.ok(assetDomain([0, 0]).high > assetDomain([0, 0]).low);
});
