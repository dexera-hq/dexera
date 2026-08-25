import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      reportsDirectory: "../../coverage/contracts",
      reporter: ["text-summary", "json-summary"],
      thresholds: {
        lines: 98.94,
        functions: 100,
        branches: 93.33,
        statements: 97.97,
        "src/**/*.ts": {
          lines: 98.94,
          functions: 100,
          branches: 93.33,
          statements: 97.97,
        },
      },
    },
  },
});
