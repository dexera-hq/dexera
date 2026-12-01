import assert from "node:assert/strict";
import test from "node:test";
import {
  byMarket,
  contribution,
  equityDomain,
  isTotal,
} from "../src/features/portfolio/equity-movements";
import { portfolioView } from "../src/features/portfolio/model";
import { snapshot } from "./portfolio-fixture";

test("waterfall geometry contains every server-provided level, including flat and negative ranges", () => {
  const view = portfolioView(snapshot())!;
  const movements = view.movements;
  const levels = movements.flatMap((item) => (isTotal(item) ? [item.to] : [item.from, item.to]));
  const { min, max, ticks } = equityDomain(movements, view.start.equityCents);
  assert.ok(Math.min(...levels) > min && Math.max(...levels) < max);
  assert.ok((Math.max(...levels) - Math.min(...levels)) / (max - min) > 0.85);
  assert.ok(ticks.every((tick) => tick >= min && tick <= max));
  for (const level of [-1000, 0, 1000]) {
    const range = equityDomain(
      movements.map((m) => ({ ...m, from: level, to: level })),
      level,
    );
    assert.ok(Number.isFinite(range.min) && range.max > range.min);
  }
  for (const entry of movements.filter(byMarket).flatMap((item) => item.entries))
    assert.deepEqual(contribution(entry), { label: entry.id, detail: "All trades of the period" });
});
