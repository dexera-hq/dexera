import { fileURLToPath, URL } from "node:url";

import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

function productionDependencyGate(command: string): Plugin {
  return {
    name: "dexera-production-dependency-gate",
    generateBundle(_options, bundle) {
      if (command !== "build") return;
      for (const output of Object.values(bundle)) {
        if (
          output.type === "chunk" &&
          Object.keys(output.modules ?? {}).some((id) =>
            id.includes("@tanstack/react-query-devtools"),
          )
        ) {
          throw new Error("TanStack Query Devtools must not be present in production chunks");
        }
      }
    },
  };
}

export default defineConfig(({ command, mode }) => ({
  plugins: [
    command === "serve" &&
      mode !== "test" &&
      paraglideVitePlugin({
        project: "../../packages/localization/project.inlang",
        outdir: "./src/paraglide",
        strategy: ["url", "localStorage", "preferredLanguage", "baseLocale"],
        urlPatterns: [
          {
            pattern: "/:path(.*)?",
            localized: [
              ["en", "/en/:path(.*)?"],
              ["fr", "/fr/:path(.*)?"],
            ],
          },
        ],
        emitTsDeclarations: true,
      }),
    react(),
    tailwindcss(),
    productionDependencyGate(command),
  ],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  build: {
    manifest: true,
    rollupOptions: {
      input: {
        app: fileURLToPath(new URL("./index.html", import.meta.url)),
        landing: fileURLToPath(new URL("./landing.html", import.meta.url)),
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}", "functions/**/*.ts", "security-headers.ts"],
      exclude: [
        "src/**/*.test.{ts,tsx}",
        "src/test/**",
        "src/paraglide/**",
        "src/components/beui/**",
        "src/lib/beui/**",
        "src/main.tsx",
        "src/landing.tsx",
      ],
      reportsDirectory: "../../coverage/web",
      reporter: ["text-summary", "json-summary"],
      thresholds: {
        lines: 75.19,
        functions: 76.06,
        branches: 66.17,
        statements: 73.45,
        "src/lib/{access-queries,api,contract-validation}.ts": {
          lines: 90,
          functions: 90,
          branches: 85,
          statements: 90,
        },
      },
    },
  },
}));
