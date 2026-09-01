import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";

const repositoryRoot = new URL("../", import.meta.url).pathname;
const webRoot = join(repositoryRoot, "apps/web");
const sourceRoots = [join(webRoot, "src"), join(webRoot, "functions")];
const sourceExtensions = /\.(?:ts|tsx|js|jsx|mjs)$/u;

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory()
      ? sourceFiles(path)
      : sourceExtensions.test(entry.name)
        ? [path]
        : [];
  });
}

test("the frontend uses BeUI instead of shadcn and handwritten Motion", () => {
  assert.equal(existsSync(join(webRoot, "components.json")), false);
  assert.equal(existsSync(join(webRoot, "src/components/ui")), false);

  const violations = [];
  for (const path of sourceRoots.flatMap(sourceFiles)) {
    const contents = readFileSync(path, "utf8");
    const displayPath = relative(repositoryRoot, path);
    const isBeuiSource =
      displayPath.startsWith("apps/web/src/components/beui/") ||
      displayPath.startsWith("apps/web/src/lib/beui/");

    if (contents.includes("motion/react") && !isBeuiSource) {
      violations.push(`${displayPath}: motion/react outside BeUI source`);
    }
    for (const forbidden of [
      "@/components/ui/",
      "radix-ui",
      "sonner",
      "class-variance-authority",
      "MotionProvider",
    ]) {
      if (contents.includes(forbidden)) {
        violations.push(`${displayPath}: contains ${forbidden}`);
      }
    }
  }

  const dependencies = JSON.parse(readFileSync(join(webRoot, "package.json"), "utf8"));
  for (const dependency of ["radix-ui", "sonner", "class-variance-authority"]) {
    assert.equal(dependencies.dependencies?.[dependency], undefined);
    assert.equal(dependencies.devDependencies?.[dependency], undefined);
  }
  assert.ok(dependencies.dependencies?.["@tanstack/react-virtual"]);
  assert.deepEqual(violations, []);
});
