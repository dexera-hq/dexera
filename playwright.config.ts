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
  globalSetup: "./tests/e2e/global-setup.ts",
  // GitHub's public runners have four cores; a fourth worker measured no faster. Locally each
  // worker takes about a core, and other worktrees, builds and editors need the rest.
  workers: 3,
  reporter: [
    ["list"],
    ["html", { outputFolder: `${directory}/report`, open: "never" }],
    ["json", { outputFile: `${directory}/results.json` }],
  ],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // No video: it would record every test to keep the failures', at about a quarter of a core per
    // page. A failure's trace has the frames.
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
      // Browser tests run against the deterministic market, news, positioning and meeting mocks,
      // offline.
      DEXERA_MARKET_DATA: "mock",
      DEXERA_NEWS: "mock",
      DEXERA_POSITIONING: "mock",
      DEXERA_MEETINGS: "mock",
      DEXERA_ECONOMIC_CALENDAR: "mock",
      // Tests run the per-minute cron themselves (`evaluateAlerts`), so each knows when it ran.
      DEXERA_SCHEDULE: "0",
    },
  },
});
