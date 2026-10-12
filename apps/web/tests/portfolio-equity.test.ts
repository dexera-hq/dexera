import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  equityDomain,
  equityInsights,
  equityMovements,
} from "../src/features/portfolio/equity-movements";
import {
  type DemoPortfolio,
  grossPnl,
  parseDemoPortfolio,
  portfolioView,
} from "../src/features/portfolio/model";

const fixture = parseDemoPortfolio(
  JSON.parse(readFileSync(new URL("../public/demo/portfolio-v1.json", import.meta.url), "utf8")),
);

test("waterfall domains keep movements prominent without clipping flat or negative levels", () => {
  for (const period of ["7d", "30d", "all"] as const) {
    const view = portfolioView(fixture, period)!;
    const movements = equityMovements(fixture, view);
    const levels = movements.flatMap((item) => (item.total ? [item.to] : [item.from, item.to]));
    const { min, max, ticks } = equityDomain(movements, view.start.equityCents);
    assert.ok(Math.min(...levels) > min);
    assert.ok(Math.max(...levels) < max);
    assert.ok((Math.max(...levels) - Math.min(...levels)) / (max - min) > 0.85);
    assert.ok(ticks.every((tick) => tick >= min && tick <= max));
  }
  const flat = { ...fixture, trades: [] };
  const movements = equityMovements(flat, portfolioView(flat, "30d")!);
  const range = equityDomain(movements, flat.initialBalanceCents);
  assert.ok(Number.isFinite(range.min) && range.max > range.min);
  const negative = equityDomain(
    movements.map((m) => ({ ...m, from: -1000, to: -500 })),
    -1000,
  );
  assert.ok(negative.min < -1000 && negative.max > -500);
});

test("equity bridge reconciles every period and every contributor to opening and closing snapshots", () => {
  for (const period of ["7d", "30d", "all"] as const) {
    const view = portfolioView(fixture, period)!;
    const bridge = equityMovements(fixture, view);
    assert.deepEqual(
      bridge.map((movement) => movement.key),
      ["start", "gains", "unrealized", "losses", "fees", "end"],
    );
    assert.equal(bridge[0]!.value, view.start.equityCents);
    assert.equal(bridge[5]!.value, view.current.equityCents);
    let running = bridge[0]!.value;
    for (const movement of bridge.slice(1, -1)) {
      assert.equal(movement.from, running);
      running += movement.value;
      assert.equal(movement.to, running);
    }
    assert.equal(running, view.current.equityCents);
    assert.ok(bridge[1]!.entries.every((entry) => entry.value > 0));
    assert.ok(bridge[3]!.entries.every((entry) => entry.value < 0));
    assert.equal(
      bridge[1]!.value + bridge[3]!.value,
      view.closed.reduce((sum, trade) => sum + grossPnl(trade, trade.exit!.priceCents), 0),
    );
    for (const movement of bridge) {
      assert.equal(
        movement.entries.reduce((sum, entry) => sum + entry.value, 0),
        movement.value,
      );
    }
  }
  assert.deepEqual(
    equityMovements(fixture, portfolioView(fixture, "30d")!).map((m) => m.value),
    [2681338, 369400, 120300, -106960, -13885, 3050193],
  );
});

test("closing an existing winner releases opening latent and never charges its entry fee twice", () => {
  const data: DemoPortfolio = {
    version: 1,
    source: "demo",
    currency: "USD",
    initialBalanceCents: 100000,
    points: Array.from({ length: 10 }, (_, i) => ({
      date: `2026-10-${String(i + 1).padStart(2, "0")}`,
      prices: { BTC: 10000 + i * 1000 },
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
        exit: { date: "2026-10-04", priceCents: 13000, feeCents: 200 },
        note: "",
      },
    ],
  };
  const bridge = equityMovements(data, portfolioView(data, "7d")!);
  // Oct 3 already includes +$10 latent and the $1 entry fee. Only the $2 exit fee belongs here.
  assert.deepEqual(
    bridge.map((m) => m.value),
    [100900, 2000, -1000, 0, -200, 101700],
  );
  assert.equal(bridge[2]!.entries[0]!.trade?.id, "DEMO-001");
  assert.match(bridge[4]!.entries[0]!.detail, /^Exit fee/);

  data.trades[0]!.exit = { date: "2026-10-03", priceCents: 12000, feeCents: 200 };
  const boundary = equityMovements(data, portfolioView(data, "7d")!);
  assert.deepEqual(
    boundary.slice(1, -1).map((m) => m.value),
    [0, 0, 0, 0],
  );

  data.trades[0]!.entryDate = "2026-10-04";
  data.trades[0]!.entryPriceCents = 13000;
  data.trades[0]!.exit = null;
  const open = equityMovements(data, portfolioView(data, "7d")!);
  assert.deepEqual(
    open.map((m) => m.value),
    [100000, 0, 6000, 0, -100, 105900],
  );
  assert.match(open[4]!.entries[0]!.detail, /^Entry fee/);
});

test("empty and loss-only bridges retain balances and do not manufacture movements", () => {
  const empty = { ...fixture, trades: [] };
  const bridge = equityMovements(empty, portfolioView(empty, "30d")!);
  assert.deepEqual(
    bridge.map((m) => m.value),
    [2500000, 0, 0, 0, 0, 2500000],
  );
  assert.ok(bridge.slice(1, -1).every((m) => m.entries.length === 0));
  const loss = {
    ...fixture,
    trades: fixture.trades
      .filter((t) => t.exit)
      .slice(0, 1)
      .map((t) => ({ ...t, entryFeeCents: 10000000 })),
  };
  const view = portfolioView(loss, "all")!;
  const negative = equityMovements(loss, view);
  assert.ok(view.current.equityCents < 0);
  assert.equal(negative[4]!.to, negative[5]!.value);
});

test("a gross winner made net-negative by fees stays in gains and fees are counted separately", () => {
  const points = [10000, 10000, 10100].map((price, i) => ({
    date: `2026-10-0${i + 1}`,
    prices: { BTC: price },
  }));
  const data: DemoPortfolio = {
    version: 1,
    source: "demo",
    currency: "USD",
    initialBalanceCents: 100000,
    points,
    trades: [
      {
        id: "DEMO-001",
        asset: "BTC",
        side: "long",
        quantityMicros: 1000000,
        entryDate: "2026-10-02",
        entryPriceCents: 10000,
        entryFeeCents: 100,
        exit: { date: "2026-10-03", priceCents: 10100, feeCents: 100 },
        note: "",
      },
    ],
  };
  const bridge = equityMovements(data, portfolioView(data, "all")!);
  assert.deepEqual(
    bridge.map((m) => m.value),
    [100000, 100, 0, 0, -200, 99900],
  );
  assert.equal(bridge[1]!.entries[0]!.trade?.id, "DEMO-001");
  assert.equal(bridge[3]!.entries.length, 0);
});

test("equity insights use paid period fees and net growth, with explicit unavailable ratios", () => {
  const bridge = equityMovements(fixture, portfolioView(fixture, "30d")!);
  const insights = equityInsights(bridge);
  assert.equal(insights.feesToGainsPct, (13885 / 369400) * 100);
  assert.equal(insights.unrealizedSharePct, (120300 / 368855) * 100);
  assert.equal(insights.changeCents, 368855);

  const scenario = (gains: number, fees: number, latent: number, change: number) =>
    bridge.map((movement) => ({
      ...movement,
      value:
        movement.key === "gains"
          ? gains
          : movement.key === "fees"
            ? fees
            : movement.key === "unrealized"
              ? latent
              : movement.key === "end"
                ? bridge[0]!.value + change
                : movement.value,
    }));
  assert.deepEqual(equityInsights(scenario(0, -100, 0, 0)), {
    feesToGainsPct: null,
    unrealizedSharePct: null,
    changeCents: 0,
  });
  assert.deepEqual(equityInsights(scenario(1000, 0, 0, 1000)), {
    feesToGainsPct: 0,
    unrealizedSharePct: 0,
    changeCents: 1000,
  });
  const down = equityInsights(scenario(1000, -2000, -500, -1500));
  assert.equal(down.feesToGainsPct, 200);
  assert.equal(down.unrealizedSharePct, null);
  assert.equal(equityInsights(scenario(1000, -100, -500, 400)).unrealizedSharePct, -125);
  assert.equal(equityInsights(scenario(1000, -100, 1500, 500)).unrealizedSharePct, 300);
});
