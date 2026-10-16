import assert from "node:assert/strict";
import test from "node:test";
import {
  annularPath,
  arcLabel,
  exposureArcs,
  hitArc,
  interpolateArc,
  type PairExposure,
  polar,
  TAU,
} from "../src/features/portfolio/exposure-geometry";
import { portfolioView } from "../src/features/portfolio/model";
import { snapshot } from "./portfolio-fixture";

test("Rust pair notionals cross the contract unchanged and retain both legs", () => {
  const data = snapshot();
  const view = portfolioView(data)!;
  assert.deepEqual(
    view.exposure.pairs.map((pair) => pair.instrument),
    ["BTC-PERP", "ETH-PERP", "SOL-PERP"],
  );
  for (const pair of view.exposure.pairs) {
    const source = data.exposure.pairs.find((item) => item.instrument === pair.instrument)!;
    assert.equal(pair.longCents, Math.round(Number(source.long) * 100));
    assert.equal(pair.shortCents, Math.round(Number(source.short) * 100));
    assert.equal(pair.share, source.share_pct);
    assert.equal(pair.grossCents, pair.longCents + pair.shortCents);
  }
  assert.equal(
    view.exposure.pairs.reduce((sum, pair) => sum + pair.grossCents, 0),
    view.exposure.grossCents,
  );
});

const pairs: PairExposure[] = [
  {
    instrument: "BTC-PERP",
    longCents: 300,
    shortCents: 300,
    grossCents: 600,
    netCents: 0,
    share: 60,
  },
  {
    instrument: "ETH-PERP",
    longCents: 0,
    shortCents: 400,
    grossCents: 400,
    netCents: -400,
    share: 40,
  },
];
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

test("sunburst area preserves gross shares and a hedged pair expands to equal sides", () => {
  const root = exposureArcs(pairs, 1000, null);
  const focused = exposureArcs(pairs, 1000, "BTC-PERP");
  const get = (id: string) => root.find((arc) => arc.node.id === id)!.geometry;
  near(get("BTC-PERP").end - get("BTC-PERP").start, TAU * 0.6);
  near(get("BTC-PERP/long").end, get("BTC-PERP/short").start);
  near(get("BTC-PERP/short").end, get("BTC-PERP").end);
  near(get("ETH-PERP").end, TAU);
  assert.equal(annularPath(get("ETH-PERP/long")), "");
  for (const side of ["long", "short"]) {
    const arc = focused.find((arc) => arc.node.id === `BTC-PERP/${side}`)!;
    near(arc.geometry.end - arc.geometry.start, Math.PI);
    assert.equal(arc.geometry.inner, get("BTC-PERP").inner);
  }
  assert.equal(focused.find((arc) => arc.node.id === "ETH-PERP/short")!.geometry.opacity, 0);
  assert.deepEqual(
    focused.map((arc) => arc.node.id),
    root.map((arc) => arc.node.id),
  );
});

test("full circles, tiny parts and interrupted morphs stay finite and hit-test current geometry", () => {
  const root = exposureArcs(pairs, 1000, null);
  const end = exposureArcs(pairs, 1000, "BTC-PERP");
  const halfway = root.map((arc, index) => ({
    node: arc.node,
    geometry: interpolateArc(arc.geometry, end[index]!.geometry, 0.35),
  }));
  for (const arc of halfway) {
    const next = interpolateArc(
      arc.geometry,
      root.find((item) => item.node.id === arc.node.id)!.geometry,
      0,
    );
    assert.deepEqual(next, arc.geometry, "a reversal starts at the current frame");
    assert.doesNotMatch(annularPath(arc.geometry), /NaN|Infinity/);
  }
  const long = halfway.find((arc) => arc.node.id === "BTC-PERP/long")!;
  const point = polar(
    (long.geometry.start + long.geometry.end) / 2,
    (long.geometry.inner + long.geometry.outer) / 2,
  );
  assert.equal(hitArc(halfway, point.x, point.y)?.id, long.node.id);
  assert.equal(hitArc(halfway, 0, 0), null);
  assert.equal(hitArc(halfway, 500, 500), null);
  const full = exposureArcs([pairs[1]!], 400, "ETH-PERP").find((arc) => arc.node.side === "short")!;
  assert.equal((annularPath(full.geometry).match(/ A/g) ?? []).length, 4);
  assert.equal(arcLabel({ ...full.geometry, end: 0.001 }, 60).visible, false);
  assert.deepEqual(exposureArcs([], 0, null), []);
});
