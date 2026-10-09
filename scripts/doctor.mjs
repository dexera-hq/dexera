import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { workerBuildVersion } from "./cloudflare.mjs";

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
version("worker-build", workerBuildVersion());
const targets = spawnSync("rustup", ["target", "list", "--installed"], { encoding: "utf8" });
check(
  "wasm32 target",
  targets.status === 0 && targets.stdout.split(/\s+/).includes("wasm32-unknown-unknown"),
  "rust-toolchain.toml installs wasm32-unknown-unknown for the Cloudflare Worker",
);
if (process.env.RUSTUP_TOOLCHAIN && process.env.RUSTUP_TOOLCHAIN !== rust) {
  check(
    "RUSTUP_TOOLCHAIN",
    false,
    `${process.env.RUSTUP_TOOLCHAIN} overrides rust-toolchain.toml (${rust}); unset it or, with mise, set MISE_RUST_VERSION=${rust}`,
  );
}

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
