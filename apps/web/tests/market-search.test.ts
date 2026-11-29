import assert from "node:assert/strict";
import test from "node:test";
import type { CommandItem } from "../src/components/arc/command-palette/command-palette";
import { rankItems } from "../src/components/arc/command-palette/rank";
import { DELISTED_TAG, rankMarket } from "../src/components/market-search/rank";

const market = (base: string, name: string, spot = false, delisted = false): CommandItem => ({
  id: `${base.toUpperCase()}-${spot ? "USDC" : "PERP"}`,
  label: `${base.toUpperCase()}-${spot ? "USDC" : "PERP"}`,
  description: spot ? `${name} / USDC` : `${name} perpetual`,
  group: delisted ? "Delisted" : spot ? "Spot" : "Perpetuals",
  keywords: [
    base,
    "USDC",
    spot ? `${base}/USDC` : `${base} perpetual`,
    delisted ? DELISTED_TAG : spot ? "spot" : "perpetual",
  ],
});

// In catalog order, where the one letter markets are far down.
const MARKETS = [
  market("BTC", "Bitcoin"),
  market("SOL", "Solana"),
  market("WLD", "WLD"),
  market("kSHIB", "kSHIB"),
  market("W", "Wormhole"),
  market("S", "Sonic"),
  market("USOL", "Unit Solana", true),
  market("G", "G", true),
  market("SNT", "SNT", false, true),
];
const ids = (query: string, items = MARKETS) =>
  rankItems(items, (item) => rankMarket(item, query)).map((item) => item.id);

test("a one letter symbol comes first, then symbols and names that start with it", () => {
  assert.deepEqual(ids("s").slice(0, 2), ["S-PERP", "SOL-PERP"]);
  assert.deepEqual(ids("w").slice(0, 2), ["W-PERP", "WLD-PERP"]);
  assert.equal(ids("s-perp")[0], "S-PERP");
  assert.equal(ids("sonic")[0], "S-PERP");
  assert.equal(ids("wormhole")[0], "W-PERP");
});

test("a spot market that matches exactly leads, with its group", () => {
  assert.deepEqual(ids("g").slice(0, 2), ["G-USDC", "USOL-USDC"]);
});

test("a group's rows stay together, a tie keeps catalog order and nothing is lost", () => {
  for (const query of ["s", "w", "usdc", "perp", "zzz"]) {
    const order = ids(query);
    assert.deepEqual([...order].sort(), MARKETS.map((item) => item.id).sort());
    const groups = order.map((id) => MARKETS.find((item) => item.id === id)?.group);
    const runs = groups.filter((group, index) => group !== groups[index - 1]);
    assert.equal(runs.length, new Set(groups).size, query);
  }
  assert.deepEqual(
    ids("zzz"),
    MARKETS.map((item) => item.id),
  );
});

test("a delisted market stays after the listed ones, even when it matches best", () => {
  assert.equal(ids("snt").at(-1), "SNT-PERP");
  assert.equal(ids("s").at(-1), "SNT-PERP");
});
