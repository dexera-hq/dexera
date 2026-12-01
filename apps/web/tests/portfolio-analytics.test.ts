import assert from "node:assert/strict";
import test from "node:test";
import { assetDomain } from "../src/features/portfolio/asset-performance-data";
import { portfolioView } from "../src/features/portfolio/model";
import { snapshot } from "./portfolio-fixture";

test("presentation retains Rust asset membership, values and exposure", () => {
  const data = snapshot();
  const view = portfolioView(data)!;
  assert.deepEqual(
    view.assets.map(({ asset, flat }) => ({ asset, flat })),
    data.assets.map(({ asset, flat }) => ({ asset, flat })),
  );
  assert.equal(
    view.assets[0]!.values.at(-1),
    Math.round(Number(data.assets[0]!.values.at(-1)) * 100),
  );
  assert.equal(view.exposure.netCents, Number(data.exposure.net) * 100);
  assert.ok(assetDomain([0, -300]).low <= -300);
  assert.ok(assetDomain([0, 0]).high > assetDomain([0, 0]).low);
});
