import assert from "node:assert/strict";
import test from "node:test";
import { API_LIMITS, isPortfolioSnapshot } from "@dexera/api-client";
import { coverage } from "../src/features/portfolio/coverage";
import {
  dateTime,
  money,
  portfolioView,
  priceText,
  tradeHistory,
} from "../src/features/portfolio/model";
import { portfolioQuery } from "../src/lib/server/portfolio";
import { snapshot } from "./portfolio-fixture";

const data = snapshot();
test("Rust amounts and timestamps cross the generated contract into presentation without recalculation", () => {
  assert.equal(portfolioView({ ...data, curve: [] }), null);
  assert.equal(tradeHistory({ ...data, curve: [] }).filtered.length, data.filtered_ids.length);
  const view = portfolioView(data)!;
  assert.equal(view.current.equityCents, 3050193);
  assert.equal(money(view.current.equityCents), "$30,501.93");
  assert.equal(view.curve[0]!.realizedCents, 0);
  assert.equal(view.positions[0]!.unrealizedCents, Number(data.positions[0]!.unrealized) * 100);
  assert.match(dateTime("2027-01-02T06:30:00Z"), /2027.*06:30.*UTC/);
  assert.equal(view.filteredNetCents, view.stats!.realizedCents);
});
test("invalid money, provenance, versions, timestamps and unbounded collections fail at the runtime contract", () => {
  for (const invalid of [
    { ...data, source: "live" },
    { ...data, calculation_version: 1 },
    { ...data, observed_at_ms: "today" },
    { ...data, filtered_net: 100 },
    { ...data, filtered_net: "1.001" },
    { ...data, trades: Array(2 * API_LIMITS.portfolio_trades + 1).fill(data.trades[0]) },
  ])
    assert.equal(isPortfolioSnapshot(invalid), false);
});
test("broken trade references and misaligned chart arrays cannot partially update a view", () => {
  assert.throws(() => portfolioView({ ...data, filtered_ids: ["unknown"] }));
  assert.throws(() => portfolioView({ ...data, curve: data.curve.slice(1) }));
  assert.throws(() => portfolioView({ ...data, movements: data.movements.slice(1) }));
  assert.throws(() => portfolioView({ ...data, assets: [{ ...data.assets[0]!, values: [] }] }));
});
test("Next validates query shape including duplicates and leaves defaults explicit", () => {
  const query = (value: string) =>
    portfolioQuery(new URL(`https://dexera.test/api/portfolio${value}`));
  assert.deepEqual(query(""), {
    period: "30d",
    search: "",
    side: undefined,
    outcome: "all",
    wallet: undefined,
  });
  assert.deepEqual(query("?period=all&side=short&outcome=wins&search=BTC"), {
    period: "all",
    search: "BTC",
    side: "short",
    outcome: "wins",
    wallet: undefined,
  });
  const wallet = "0b6e3f7a-8f0e-4c55-9a53-3f4f3d0b9d10";
  assert.equal(query(`?wallet=${wallet}`)?.wallet, wallet);
  for (const value of [
    "?owner=someone",
    "?period=1d",
    "?side=all",
    "?wallet=0x1",
    "?wallet=",
    "?outcome=flat",
    "?period=7d&period=all",
    "?search=%00",
    `?search=${"x".repeat(API_LIMITS.portfolio_search_chars + 1)}`,
  ])
    assert.equal(query(value), undefined, value);
});
test("what is unknown is said to be unknown, and never shown as zero", () => {
  const point = { ...data.curve.at(-1)!, realized: null, pnl: "1.00" };
  const own = {
    included: 1,
    unread: 1,
    covered: false,
    trades_from_ms: Date.UTC(2027, 0, 2),
    partial_trades: 2,
    trades_cut: false,
    transfers: null,
    difference: null,
    position_differences: 1,
    vaults: null,
    sub_accounts: 3,
    balances: [{ token: "HYPE", total: "10.500000", value: null }],
  };
  const partial = {
    ...data,
    curve: [{ ...point, at_ms: point.at_ms - 1 }, point],
    stats: null,
    assets: [],
    wallets: own,
    trades: data.trades.map((trade) => ({
      ...trade,
      opened_at_ms: null,
      entry_price: null,
      gross_pnl: null,
      net_pnl: null,
      fees: null,
    })),
    movements: [
      { kind: "start", value: "1.00", from: "0.00", to: "1.00", entries: [] },
      { kind: "other", value: "1.00", from: "1.00", to: "2.00", entries: [] },
      { kind: "end", value: "2.00", from: "0.00", to: "2.00", entries: [] },
    ],
  };
  assert.ok(isPortfolioSnapshot(partial));
  const view = portfolioView(partial)!;
  assert.equal(view.stats, null);
  assert.deepEqual([view.current.realizedCents, view.current.pnlCents], [null, 100]);
  const [trade] = view.closed;
  assert.deepEqual(
    [trade!.netCents, trade!.feesCents, trade!.entryPriceCents, trade!.openedAt],
    [null, null, null, null],
  );
  assert.equal(view.wallets.balances[0]!.total, "10.5");
  const text = coverage(view).join(" ");
  for (const part of [
    /not wholly known: trades can be read from Jan 2, 2027/,
    /1 wallet was not read yet/,
    /2 trades have no known result/,
    /1 position differs/,
    /vaults is unknown/,
    /3 sub-accounts are not included/,
  ])
    assert.match(text, part);
  assert.doesNotMatch(text, /agree|moved/);
  const agreeing = { ...view.wallets, covered: true, differenceCents: 0 };
  assert.match(coverage({ ...view, wallets: agreeing }).join(" "), /agree with Hyperliquid/);
  assert.match(
    coverage({ ...view, wallets: { ...agreeing, differenceCents: -250 } }).join(" "),
    /moved -\$2\.50 more/,
  );
});
test("cheap assets keep the digits that tell their prices apart", () => {
  assert.equal(priceText(3_000_000), "$30,000.00");
  assert.equal(priceText(123.456), "$1.2346");
  assert.equal(priceText(0.00001234 * 100), "$0.00001234");
});
