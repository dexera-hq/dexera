import assert from "node:assert/strict";
import test from "node:test";
import { API_LIMITS, isPortfolioEvent, isPortfolioSnapshot } from "@dexera/api-client";
import { dateTime, money, portfolioView, priceNotice } from "../src/features/portfolio/model";
import { portfolioQuery } from "../src/lib/server/portfolio";
import { snapshot } from "./portfolio-fixture";

const data = snapshot();
test("Rust amounts and timestamps cross the generated contract into presentation without recalculation", () => {
  const view = portfolioView(data)!;
  assert.equal(view.current.equityCents, 3050193);
  assert.equal(money(view.current.equityCents), "$30,501.93");
  assert.equal(view.curve[0]!.realizedCents, 0);
  assert.equal(view.positions[0]!.unrealizedCents, Number(data.positions[0]!.unrealized) * 100);
  assert.match(dateTime("2027-01-02T06:30:00Z"), /2027.*06:30.*UTC/);
  assert.equal(view.filteredNetCents, view.stats.realizedCents);
  assert.ok(isPortfolioEvent({ type: "snapshot", snapshot: data }));
});
test("invalid money, provenance, versions, timestamps and unbounded collections fail at the runtime contract", () => {
  for (const invalid of [
    { ...data, source: "live" },
    { ...data, calculation_version: 2 },
    { ...data, observed_at_ms: "today" },
    { ...data, filtered_net: 100 },
    { ...data, filtered_net: "1.001" },
    { ...data, trades: Array(API_LIMITS.portfolio_trades + 1).fill(data.trades[0]) },
  ])
    assert.equal(isPortfolioSnapshot(invalid), false);
  assert.equal(isPortfolioEvent({ type: "snapshot", snapshot: {} }), false);
});
test("broken trade references and misaligned chart arrays cannot partially update a view", () => {
  assert.throws(() => portfolioView({ ...data, filtered_ids: ["unknown"] }));
  assert.throws(() => portfolioView({ ...data, curve: [] }));
  assert.throws(() => portfolioView({ ...data, previous: [] }));
  assert.throws(() => portfolioView({ ...data, assets: [{ ...data.assets[0]!, values: [] }] }));
});
test("Next validates query shape including duplicates and leaves defaults explicit", () => {
  const query = (value: string) =>
    portfolioQuery(new URL(`https://dexera.test/api/portfolio${value}`));
  assert.deepEqual(query(""), { period: "30d", search: "", side: undefined, outcome: "all" });
  assert.deepEqual(query("?period=all&side=short&outcome=wins&search=BTC"), {
    period: "all",
    search: "BTC",
    side: "short",
    outcome: "wins",
  });
  for (const value of [
    "?owner=someone",
    "?period=1d",
    "?side=all",
    "?outcome=flat",
    "?period=7d&period=all",
    "?search=%00",
    `?search=${"x".repeat(101)}`,
  ])
    assert.equal(query(value), undefined, value);
});
test("stale or simulated prices are labeled; current ones are not", () => {
  const view = portfolioView(data)!;
  assert.equal(priceNotice(view.prices), null);
  const asOfMs = Date.UTC(2027, 0, 15, 8, 4, 5);
  assert.deepEqual(priceNotice({ source: "hyperliquid", asOfMs, stale: true }), {
    badge: "Delayed prices",
    text: "Hyperliquid is unavailable. Showing its prices from 08:04:05 UTC.",
  });
  assert.equal(
    priceNotice({ source: "simulated", asOfMs, stale: true })!.badge,
    "Simulated prices",
  );
  assert.equal(priceNotice({ source: "hyperliquid", asOfMs, stale: false }), null);
});
