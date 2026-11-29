import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { packageError } from "../../scripts/check-architecture.mjs";
import { sums, vendoredFiles } from "../../scripts/skullet.mjs";

const vendor = new URL("../../vendor/skullet/", import.meta.url);

test("the vendored Skullet is the build that was reviewed", () => {
  assert.equal(sums(), readFileSync(new URL("SHA256SUMS", vendor), "utf8"));
});

test("the vendored Skullet needs no runtime code generation, network or install scripts", () => {
  for (const file of vendoredFiles().filter((name) => name.endsWith(".mjs"))) {
    const source = readFileSync(new URL(file, vendor), "utf8");
    assert.doesNotMatch(source, /\beval\(|\bFunction\(|\bfetch\(|XMLHttpRequest|sendBeacon/);
  }
  assert.equal(
    JSON.parse(readFileSync(new URL("package.json", vendor), "utf8")).scripts,
    undefined,
  );
});

test("only the shared loading setup imports Skullet", () => {
  assert.equal(packageError("apps/web/src/components/loading/loading.tsx", "skullet/react"), null);
  for (const specifier of ["skullet", "skullet/react"]) {
    assert.match(
      packageError("apps/web/src/features/alerts/a.tsx", specifier),
      /components\/loading/,
    );
  }
  assert.equal(packageError("apps/web/src/features/alerts/a.tsx", "skullets"), null);
});
