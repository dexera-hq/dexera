import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig, devices } from "@playwright/test";

import { E2E_TEST_TOKEN } from "./e2e/support/constants";

function port(name: string, fallback: number, maximum = 65_535) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${name} must be an integer between 1 and ${maximum}`);
  }
  return value;
}

const maximumServerPort = 65_535 - 1_000;
const apiPort = port("E2E_API_PORT", 8788, maximumServerPort);
const webPort = port("E2E_WEB_PORT", 4173, maximumServerPort);
const providerPort = port("E2E_PROVIDER_PORT", 8790);
const apiOrigin = `http://127.0.0.1:${apiPort}`;
const webOrigin = `http://127.0.0.1:${webPort}`;
const apiServiceName = `dexera-api-e2e-${apiPort}`;
const root = path.dirname(fileURLToPath(import.meta.url));
const stateDirectory = path.join(root, ".wrangler", "e2e");
const apiEnvironment = path.join(stateDirectory, "api.env");

export default defineConfig({
  testDir: "./e2e/tests",
  outputDir: "test-results",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // Local Wrangler service bindings can briefly recycle between browser
  // projects; use the same single retry locally that CI already relied on.
  retries: 1,
  workers: 1,
  reporter: process.env.CI ? [["line"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: webOrigin,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      name: "Provider stub",
      command: "node e2e/support/provider-stub.mjs",
      env: { E2E_PROVIDER_PORT: String(providerPort) },
      url: `http://127.0.0.1:${providerPort}/health`,
      reuseExistingServer: false,
    },
    {
      name: "API Worker",
      command: [
        "pnpm --filter @dexera/api exec wrangler dev ../../e2e/support/api-worker.mjs",
        "--config wrangler.jsonc",
        `--name ${apiServiceName}`,
        "--local",
        `--port ${apiPort}`,
        `--inspector-port ${apiPort + 1000}`,
        `--persist-to ${stateDirectory}`,
        `--env-file ${apiEnvironment}`,
        `--var BETTER_AUTH_URL:${apiOrigin}`,
        `--var WEB_ORIGIN:${webOrigin}`,
        "--var WAITLIST_ENABLED:true",
        '--var "RESEND_FROM:E2E <e2e@example.invalid>"',
        `--var RESEND_API_URL:http://127.0.0.1:${providerPort}`,
        `--var E2E_TEST_TOKEN:${E2E_TEST_TOKEN}`,
        "--log-level warn",
        "--show-interactive-dev-session=false",
      ].join(" "),
      url: `${apiOrigin}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      name: "Pages application",
      command: [
        "pnpm --filter @dexera/web exec wrangler pages dev dist",
        "--ip 127.0.0.1",
        `--port ${webPort}`,
        `--inspector-port ${webPort + 1000}`,
        `--persist-to ${stateDirectory}`,
        `--binding API_ORIGIN=${apiOrigin}`,
        `--service API=${apiServiceName}`,
        "--log-level warn",
        "--show-interactive-dev-session=false",
      ].join(" "),
      url: `${webOrigin}/robots.txt`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
  projects: [
    { name: "chromium-smoke", use: { ...devices["Desktop Chrome"] } },
    {
      name: "firefox",
      use: {
        ...devices["Desktop Firefox"],
        launchOptions: { firefoxUserPrefs: { "network.proxy.type": 0 } },
      },
    },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
