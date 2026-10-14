import assert from "node:assert/strict";
import test from "node:test";
import { portfolioView } from "../src/features/portfolio/model";
import { performanceValue } from "../src/features/portfolio/performance";
import { snapshot } from "./portfolio-fixture";

test("metric selectors use rebased API curves and preserve absent comparisons", () => {
  const view = portfolioView(snapshot())!;
  const last = view.curve.at(-1)!;
  assert.equal(performanceValue(last, view.start, "realized"), last.realizedCents);
  assert.equal(performanceValue(last, view.start, "equity"), last.equityCents);
  assert.equal(performanceValue(last, view.start, "unrealized"), last.unrealizedCents);
  assert.equal(performanceValue(last, view.start, "drawdown"), last.drawdownPct);
  assert.equal(portfolioView(snapshot("all"))!.previous, null);
});
