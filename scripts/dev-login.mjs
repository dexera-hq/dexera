import { spawn } from "node:child_process";
import process from "node:process";
import { pathToFileURL } from "node:url";

export function developmentLoginUrl(environment = process.env) {
  const port = environment.API_PORT || "8787";
  return `http://localhost:${port}/__dev/login`;
}

export function browserCommand(platform = process.platform, loginUrl = developmentLoginUrl()) {
  if (platform === "darwin") return { command: "open", args: [loginUrl] };
  if (platform === "win32") return { command: "cmd", args: ["/c", "start", "", loginUrl] };
  return { command: "xdg-open", args: [loginUrl] };
}

export async function waitForDevelopmentApi(
  fetchImplementation = fetch,
  loginUrl = developmentLoginUrl(),
) {
  const healthUrl = new URL("/health", loginUrl);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const response = await fetchImplementation(healthUrl, {
        signal: AbortSignal.timeout(500),
      });
      if (response.ok) return;
    } catch {
      // The development Worker may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Dexera's local API is not running. Start it with `pnpm dev` first.");
}

export async function main() {
  const loginUrl = developmentLoginUrl();
  await waitForDevelopmentApi(fetch, loginUrl);
  const { command, args } = browserCommand(process.platform, loginUrl);
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  child.unref();
  console.log(`Opening the Dexera development session at ${loginUrl}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Could not open the development login");
    process.exitCode = 1;
  });
}
