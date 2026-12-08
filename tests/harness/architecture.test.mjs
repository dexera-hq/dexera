import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  boundaryError,
  checkArchitecture,
  importsIn,
  packageError,
} from "../../scripts/check-architecture.mjs";

test("rejects reverse layers, feature coupling and packages importing apps", () => {
  assert.match(
    boundaryError("apps/web/src/lib/time.ts", "apps/web/src/app/page.tsx"),
    /cannot import/,
  );
  assert.match(
    boundaryError("apps/web/src/components/button.tsx", "apps/web/src/features/orders/view.tsx"),
    /cannot import/,
  );
  assert.match(
    boundaryError("apps/web/src/features/orders/a.ts", "apps/web/src/features/portfolio/b.ts"),
    /siblings/,
  );
  assert.match(
    boundaryError("packages/api-client/src/index.ts", "apps/web/src/lib/config.ts"),
    /cannot depend/,
  );
});

test("allows composition toward lower layers and within a feature", () => {
  assert.equal(
    boundaryError("apps/web/src/app/page.tsx", "apps/web/src/components/button.tsx"),
    null,
  );
  assert.equal(
    boundaryError("apps/web/src/features/orders/a.ts", "apps/web/src/features/orders/b.ts"),
    null,
  );
  assert.equal(
    boundaryError("apps/web/src/components/button.tsx", "apps/web/src/lib/utils.ts"),
    null,
  );
});

test("toasts go through components/toast, and only the Rare UI toast imports sonner", () => {
  const rare = "apps/web/src/components/rare/toast/toast.tsx";
  assert.match(boundaryError("apps/web/src/features/alerts/a.tsx", rare), /components\/toast/);
  assert.match(boundaryError("apps/web/src/components/outcome/a.ts", rare), /components\/toast/);
  assert.equal(boundaryError("apps/web/src/components/toast/toast.tsx", rare), null);
  assert.equal(packageError(rare, "sonner"), null);
  assert.match(packageError("apps/web/src/components/toast/toast.tsx", "sonner"), /Rare UI toast/);
  assert.match(packageError("apps/web/src/features/alerts/a.tsx", "sonner"), /Rare UI toast/);
});

test("parses imports, re-exports, require and dynamic imports without matching comments", () => {
  const source = `// import x from 'ignored';
    import type { X } from '@/lib/types';
    export { X } from '../app/private';
    const a = import('@/features/other');
    const b = require('../lib/value');
    const c = import(variable);
    type T = import('../app/types').T;
    import d = require('../app/d');`;
  assert.deepEqual(importsIn(source, "fixture.ts"), [
    "@/lib/types",
    "../app/private",
    "@/features/other",
    "../lib/value",
    null,
    "../app/types",
    "../app/d",
  ]);
});

function fixture(context) {
  const root = mkdtempSync(join(tmpdir(), "dexera-architecture-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, content) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  const configure = (area, paths = {}) => {
    write(
      `${area}/tsconfig.json`,
      JSON.stringify({
        compilerOptions: {
          module: "esnext",
          moduleResolution: "bundler",
          paths,
        },
        include: ["src"],
      }),
    );
  };
  configure("apps/web", { "@/*": ["./src/*"] });
  write("apps/web/src/lib/value.ts", "export const value = 1;");
  return { root, write, configure };
}

test("resolves relative imports and aliases through allowed composition", (context) => {
  const { root, write } = fixture(context);
  write(
    "apps/web/src/app/page.ts",
    `
    import { value } from "@/components/button";
    export { order } from "../features/orders/model";
    export const page = value;
  `,
  );
  write("apps/web/src/components/button.ts", 'export { value } from "../lib/value";');
  write("apps/web/src/features/orders/model.ts", 'export { value as order } from "@/lib/value";');
  assert.deepEqual(checkArchitecture(root), []);
});

test("resolves forbidden relative re-exports, aliases and dynamic imports", (context) => {
  const { root, write } = fixture(context);
  write("apps/web/src/app/private.ts", "export const value = 1;");
  write("apps/web/src/lib/reverse.ts", 'import { value } from "@/app/private";');
  write("apps/web/src/components/bridge.ts", 'export { order } from "../features/orders/model";');
  write("apps/web/src/features/orders/model.ts", "export const order = 1;");
  write("apps/web/src/features/portfolio/model.ts", "export const portfolio = 1;");
  write(
    "apps/web/src/features/orders/cross.ts",
    'const other = import("@/features/portfolio/model");',
  );
  const errors = checkArchitecture(root);
  assert.equal(errors.length, 3);
  assert.ok(errors.some((error) => /lib\/reverse.ts.*lib cannot import app/.test(error)));
  assert.ok(
    errors.some((error) => /components\/bridge.ts.*components cannot import features/.test(error)),
  );
  assert.ok(errors.some((error) => /orders\/cross.ts.*siblings/.test(error)));
});

test("a generated directory cannot hide a forbidden dependency", (context) => {
  const { root, write } = fixture(context);
  write("apps/web/src/app/private.ts", "export const value = 1;");
  write("apps/web/src/lib/consumer.ts", 'export { value } from "./generated/bridge";');
  write("apps/web/src/lib/generated/bridge.ts", 'export { value } from "../../app/private";');
  const errors = checkArchitecture(root);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /lib\/generated\/bridge.ts.*lib cannot import app/);
});

test("discovers new shared packages and checks their generated source", (context) => {
  const { root, write, configure } = fixture(context);
  configure("packages/new-client", { "@web/*": ["../../apps/web/src/*"] });
  write("packages/new-client/src/generated/bridge.ts", 'export { value } from "@web/lib/value";');
  const errors = checkArchitecture(root);
  assert.equal(errors.length, 1);
  assert.match(
    errors[0],
    /packages\/new-client\/src\/generated\/bridge.ts.*cannot depend on applications/,
  );
});

test("new packages need a tsconfig instead of silently escaping inspection", (context) => {
  const { root, write } = fixture(context);
  write(
    "packages/new-client/src/index.ts",
    'export { value } from "../../../apps/web/src/lib/value";',
  );
  const errors = checkArchitecture(root);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /packages\/new-client\/tsconfig.json is required/);
});

test("invalid TypeScript configuration produces an actionable diagnostic", (context) => {
  const { root, write } = fixture(context);
  write("apps/web/tsconfig.json", '{ "compilerOptions": ');
  assert.match(checkArchitecture(root)[0], /^apps\/web\/tsconfig.json:/);
});
