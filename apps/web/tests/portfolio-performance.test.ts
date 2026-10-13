import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { previousAssetResults } from "../src/features/portfolio/asset-performance-data";
import {
  type DemoPortfolio,
  parseDemoPortfolio,
  portfolioView,
} from "../src/features/portfolio/model";
import {
  performanceChanges,
  performanceValue,
  previousPerformance,
  relativeChange,
} from "../src/features/portfolio/performance";

const prices = [
  10000, 11000, 9000, 12000, 11000, 10000, 9500, 10000, 9000, 12000, 10000, 13000, 15000, 12000,
  11000,
];
const data: DemoPortfolio = parseDemoPortfolio({
  version: 1,
  source: "demo",
  currency: "USD",
  initialBalanceCents: 100000,
  points: prices.map((price, index) => ({
    date: `2026-10-${String(index + 1).padStart(2, "0")}`,
    prices: { BTC: price, ETH: 10000, SOL: 10000 },
  })),
  trades: [
    {
      id: "DEMO-001",
      asset: "BTC",
      side: "long",
      quantityMicros: 1000000,
      entryDate: "2026-10-02",
      entryPriceCents: 11000,
      entryFeeCents: 100,
      exit: { date: "2026-10-08", priceCents: 10000, feeCents: 100 },
      note: "",
    },
    {
      id: "DEMO-002",
      asset: "BTC",
      side: "short",
      quantityMicros: 1000000,
      entryDate: "2026-10-07",
      entryPriceCents: 9500,
      entryFeeCents: 0,
      exit: { date: "2026-10-09", priceCents: 9000, feeCents: 0 },
      note: "",
    },
  ],
});

test("comparison shares its boundary snapshot but counts each closed result in only one period", () => {
  const previous = previousPerformance(data, "7d")!;
  const current = portfolioView(data, "7d")!;
  assert.equal(previous.length, 8);
  assert.equal(previous[0]!.date, "2026-10-01");
  assert.equal(previous.at(-1)!.date, current.start.date);
  assert.equal(current.current.date, "2026-10-15");
  assert.equal(performanceValue(previous[0]!, previous[0]!, "realized"), 0);
  assert.equal(performanceValue(current.curve[0]!, current.curve[0]!, "realized"), 0);
  assert.equal(performanceValue(previous.at(-1)!, previous[0]!, "realized"), -1200);
  assert.equal(performanceValue(current.curve.at(-1)!, current.curve[0]!, "realized"), 500);
  assert.equal(performanceValue(previous.at(-1)!, previous[0]!, "equity"), 98300);
  assert.equal(performanceValue(previous.at(-1)!, previous[0]!, "unrealized"), -500);
  assert.equal(current.current.equityCents, 99300);
  assert.deepEqual([...previousAssetResults(data, "7d")!], [["BTC", -1200]]);
});

test("the prior drawdown uses its own peak and never includes later marks or trade exits", () => {
  const previous = previousPerformance(data, "7d")!;
  assert.equal(previous[0]!.drawdownPct, 0);
  assert.equal(previous[3]!.equityCents, 100900);
  assert.equal(previous[3]!.drawdownPct, 0);
  assert.equal(
    performanceValue(previous.at(-1)!, previous[0]!, "drawdown"),
    (-2600 / 100900) * 100,
  );
  assert.equal(portfolioView(data, "7d")!.curve[0]!.drawdownPct, 0);
});

test("all history, missing history and truncated windows have no fabricated comparison", () => {
  assert.equal(previousPerformance(data, "all"), null);
  assert.equal(previousPerformance(data, "30d"), null);
  assert.equal(previousPerformance({ ...data, points: data.points.slice(0, 14) }, "7d"), null);
  assert.equal(previousPerformance({ ...data, points: [] }, "7d"), null);
  assert.equal(previousAssetResults(data, "all"), null);
  assert.equal(previousAssetResults(data, "30d"), null);
});

test("relative changes preserve improvement across negative references and expose missing bases", () => {
  assert.equal(relativeChange(150, 100), 50);
  assert.equal(relativeChange(-50, -100), 50);
  assert.equal(relativeChange(-150, -100), -50);
  assert.equal(relativeChange(100, -100), 200);
  assert.equal(relativeChange(-50, 100), -150);
  assert.equal(relativeChange(0, 100), -100);
  assert.equal(relativeChange(100, 0), null);
  assert.equal(relativeChange(0, 0), null);
  assert.equal(relativeChange(100, null), null);
});

test("the demo's 30-day indicators use returns, prior net results, open snapshots and drawdown points", () => {
  const demo = parseDemoPortfolio(
    JSON.parse(readFileSync(new URL("../public/demo/portfolio-v1.json", import.meta.url), "utf8")),
  );
  const changes = performanceChanges(portfolioView(demo, "30d")!, previousPerformance(demo, "30d"));
  assert.deepEqual(
    Object.values(changes).map((value) => value?.toFixed(2)),
    ["13.76", "25.76", "729.09", "1.65"],
  );
  const all = performanceChanges(portfolioView(demo, "all")!, null);
  assert.equal(all.equity.toFixed(2), "22.01");
  assert.equal(all.realized, null);
  assert.equal(all.unrealized, null);
  assert.equal(all.drawdown, null);
  const flat = { ...demo, trades: [] };
  assert.deepEqual(
    performanceChanges(portfolioView(flat, "7d")!, previousPerformance(flat, "7d")),
    {
      equity: 0,
      realized: null,
      unrealized: null,
      drawdown: 0,
    },
  );
});
