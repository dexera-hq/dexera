import assert from "node:assert/strict";
import test from "node:test";
import { assetDomain } from "../src/features/portfolio/asset-performance-data";
import { portfolioView } from "../src/features/portfolio/model";
import { snapshot } from "./portfolio-fixture";

test("presentation retains Rust asset membership, comparisons and exposure", () => {
  const data = snapshot();
  const view = portfolioView(data)!;
  assert.deepEqual(view.visibleAssets, data.visible_assets);
  assert.deepEqual(view.assetSeries[0]!.change, {
    percent: data.assets[0]!.change_pct,
    flat: data.assets[0]!.flat,
  });
  assert.equal(view.exposure.netCents, Number(data.exposure.net) * 100);
  assert.ok(assetDomain([0, -300]).low <= -300);
  assert.ok(assetDomain([0, 0]).high > assetDomain([0, 0]).low);
});
