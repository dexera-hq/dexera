import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      reportsDirectory: "../../coverage/localization",
      reporter: ["text-summary", "json-summary"],
      thresholds: {
        lines: 100,
        functions: 100,
        branches: 89.47,
        statements: 100,
      },
    },
  },
});
