import { defineConfig, devices } from "@playwright/test";
import { artifactDirectory, portsFor } from "./scripts/runtime.mjs";

const root = import.meta.dirname;
const ports = portsFor(root);
const directory = artifactDirectory(root, "e2e", process.env.DEXERA_ARTIFACT_DIR);
process.env.DEXERA_ARTIFACT_DIR = directory;
const baseURL = `http://127.0.0.1:${ports.web}`;

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: `${directory}/results`,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  // A public repository's GitHub runners have four cores. CI_WORKERS overrides it to measure.
  workers: process.env.CI ? Number(process.env.CI_WORKERS ?? 4) : undefined,
  reporter: [
    ["list"],
    ["html", { outputFolder: `${directory}/report`, open: "never" }],
    ["json", { outputFile: `${directory}/results.json` }],
  ],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Recording every test to keep the failures' videos costs CI's two cores most; traces and
    // screenshots still cover a failure there.
    video: process.env.CI ? "off" : "retain-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    {
      name: "mobile-chromium",
      // Only tests tagged PHONE (tests/e2e/fixtures.ts) repeat on the phone.
      grep: /@phone/,
      use: { ...devices["Pixel 7"], reducedMotion: "reduce" },
    },
  ],
  webServer: {
    command: "node scripts/dev.mjs --production",
    url: `${baseURL}/api/health`,
    // The first run compiles the Rust Worker to WebAssembly.
    timeout: 600000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 10000 },
    env: {
      DEXERA_ARTIFACT_DIR: directory,
      DEXERA_API_PORT: String(ports.api),
      DEXERA_WEB_PORT: String(ports.web),
      // Browser tests run against the deterministic market mock, offline.
      DEXERA_MARKET_DATA: "mock",
    },
  },
});
