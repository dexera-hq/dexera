import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import path from "node:path";
import { defineConfig } from "vitest/config";

const d1Migrations = await readD1Migrations(
  path.resolve(import.meta.dirname, "../../migrations/d1"),
);

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: {
        configPath: path.resolve(import.meta.dirname, "../../wrangler/wrangler.jsonc"),
      },
    }),
  ],
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    provide: { d1Migrations },
  },
});
