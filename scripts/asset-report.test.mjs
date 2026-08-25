import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { enforceBudgets, recommendedBudget } from "../apps/web/scripts/asset-budgets.mjs";
import { collectManifestGraph, createAssetReport } from "../apps/web/scripts/asset-report.mjs";

const temporaryDirectories = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true })),
  );
});

async function assetFixture() {
  const distDirectory = await mkdtemp(path.join(os.tmpdir(), "dexera-assets-"));
  temporaryDirectories.push(distDirectory);
  const files = {
    "index.html": "app",
    "landing.html": "landing",
    "assets/app.js": "a".repeat(50),
    "assets/landing.js": "l".repeat(40),
    "assets/shared.js": "s".repeat(30),
    "assets/styles.css": "body{color:black}",
    "assets/font.woff2": "font",
    "media/image.png": "image",
    "media/dexera-seedance.mp4": "landscape",
    "media/dexera-seedance-portrait.mp4": "portrait",
  };
  for (const [name, contents] of Object.entries(files)) {
    const target = path.join(distDirectory, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
  const manifest = {
    "index.html": { file: "assets/app.js", isEntry: true, imports: ["_shared.js"] },
    "landing.html": { file: "assets/landing.js", isEntry: true, imports: ["_shared.js"] },
    "_shared.js": { file: "assets/shared.js" },
  };
  await mkdir(path.join(distDirectory, ".vite"), { recursive: true });
  await writeFile(path.join(distDirectory, ".vite", "manifest.json"), JSON.stringify(manifest));
  const routeRoots = Object.fromEntries(
    ["landing", "public", "auth", "member", "admin"].map((route) => [
      route,
      [route === "landing" ? "landing.html" : "index.html"],
    ]),
  );
  return { distDirectory, manifest, routeRoots };
}

describe("production asset report", () => {
  it("walks manifest imports once and reports sorted route and asset totals", async () => {
    const fixture = await assetFixture();
    const report = await createAssetReport(fixture);

    assert.deepEqual(
      [...collectManifestGraph(fixture.manifest, ["index.html"])],
      ["assets/app.js", "assets/shared.js"],
    );
    assert.equal(report.metrics["javascript.shared"].rawBytes, 30);
    assert.equal(report.metrics["route.public"].rawBytes, 80);
    assert.deepEqual(Object.keys(report.metrics), Object.keys(report.metrics).sort());
  });

  it("rejects unknown files, bad budget shapes, and exceeded ceilings", async () => {
    const fixture = await assetFixture();
    await writeFile(path.join(fixture.distDirectory, "unexpected.bin"), "unknown");
    await assert.rejects(createAssetReport(fixture), /does not classify emitted file/u);
    await rm(path.join(fixture.distDirectory, "unexpected.bin"));
    const report = await createAssetReport(fixture);
    assert.throws(() => enforceBudgets(report, {}), /configuration is malformed/u);
    const budgets = Object.fromEntries(
      Object.entries(report.metrics).map(([name, metric]) => [name, recommendedBudget(metric)]),
    );
    enforceBudgets(report, { budgets });
    budgets.css.rawBytes = 1;
    assert.throws(() => enforceBudgets(report, { budgets }), /Reviewed 5% ceilings/u);
  });
});
