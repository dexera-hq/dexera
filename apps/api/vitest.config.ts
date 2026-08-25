import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

const migrationsPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../packages/db/drizzle",
);

export default defineConfig({
  test: {
    setupFiles: ["./test/setup.ts"],
    coverage: {
      provider: "istanbul",
      include: ["src/**/*.ts", "../../packages/db/src/**/*.ts"],
      exclude: ["src/paraglide/**", "src/env.ts", "src/email.ts"],
      reportsDirectory: "../../coverage/api",
      reporter: ["text-summary", "json-summary"],
      thresholds: {
        lines: 80.69,
        functions: 83.16,
        branches: 74.33,
        statements: 78.05,
        "src/{access,http,turnstile}.ts": {
          lines: 90,
          functions: 90,
          branches: 85,
          statements: 90,
        },
      },
    },
  },
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(migrationsPath),
          BETTER_AUTH_SECRET: "test-secret-that-is-at-least-thirty-two-characters",
          BOOTSTRAP_ADMIN_EMAILS: "admin@example.com",
          GOOGLE_CLIENT_ID: "test-google-client-id.apps.googleusercontent.com",
          GOOGLE_CLIENT_SECRET: "test-google-client-secret",
          RESEND_API_KEY: "re_test_key",
          TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
        },
      },
    })),
  ],
});
