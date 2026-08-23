import path from "node:path";
import { fileURLToPath } from "node:url";

function port(name: string, fallback: number, maximum = 65_535) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${name} must be an integer between 1 and ${maximum}`);
  }
  return value;
}

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const stateDirectory = path.join(root, ".wrangler", "e2e");
const maximumServerPort = 65_535 - 1_000;
export const apiPort = port("E2E_API_PORT", 8788, maximumServerPort);
export const webPort = port("E2E_WEB_PORT", 4173, maximumServerPort);
export const providerPort = port("E2E_PROVIDER_PORT", 8790);
export const apiOrigin = `http://127.0.0.1:${apiPort}`;
export const webOrigin = `http://127.0.0.1:${webPort}`;
export const providerOrigin = `http://127.0.0.1:${providerPort}`;
