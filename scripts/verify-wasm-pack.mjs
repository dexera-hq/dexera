import { readFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const policy = JSON.parse(await readFile(path.join(root, "toolchain-policy.json"), "utf8"));
const expected = policy.tools["wasm-pack"].version;
const result = spawnSync("rustup", ["run", policy.tools.rust.version, "wasm-pack", "--version"], {
  encoding: "utf8",
});

if (result.status !== 0) {
  throw new Error(
    `wasm-pack ${expected} is required; install it with cargo install wasm-pack --version ${expected} --locked`,
  );
}

if (result.stdout.trim() !== `wasm-pack ${expected}`) {
  throw new Error(`wasm-pack must be ${expected}; found ${result.stdout.trim()}`);
}

console.log(`wasm-pack ${expected} is installed.`);
