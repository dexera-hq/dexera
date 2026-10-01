import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

let failed = false;
function check(name, ok, detail) {
  console.log(`${ok ? "OK" : "FAIL"} ${name}: ${detail}`);
  if (!ok) failed = true;
}
function version(command, expected) {
  const result = spawnSync(command, ["--version"], { encoding: "utf8" });
  const output =
    result.stdout?.trim() || result.error?.message || result.stderr?.trim() || "not available";
  check(
    command,
    result.status === 0 && output.split(/\s+/).includes(expected),
    `${output}; expected ${expected}`,
  );
}

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const rust = readFileSync(new URL("../rust-toolchain.toml", import.meta.url), "utf8").match(
  /channel\s*=\s*"([^"]+)"/,
)?.[1];
check(
  "platform",
  ["darwin", "linux"].includes(process.platform),
  `${process.platform}; local process groups require macOS or Linux`,
);
const nodeMajor = Number(process.versions.node.split(".")[0]);
check(
  "Node.js",
  nodeMajor >= 24 && nodeMajor < 27,
  `${process.version}; expected ${manifest.engines.node}`,
);
version("pnpm", manifest.packageManager.split("@")[1]);
version("rustc", rust ?? "missing rust-toolchain.toml channel");
version("cargo", rust ?? "missing rust-toolchain.toml channel");

try {
  const { chromium } = await import("@playwright/test");
  const executable = chromium.executablePath();
  check(
    "Chromium installed",
    existsSync(executable),
    existsSync(executable)
      ? executable
      : `${executable}; run pnpm exec playwright install chromium`,
  );
  if (existsSync(executable)) {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
    check("Chromium launch", true, "browser and system libraries available");
  }
} catch (error) {
  check(
    "Playwright",
    false,
    `${error.message}\nInstall dependencies with pnpm install, then pnpm exec playwright install chromium (Linux CI: --with-deps).`,
  );
}
process.exitCode = failed ? 1 : 0;
