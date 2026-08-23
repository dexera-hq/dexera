import { pathToFileURL } from "node:url";

import { requestIdSchema } from "@dexera/contracts";

import {
  checkPages,
  checkRecovery,
  checkWorker,
  SmokeCheckError,
} from "./production-smoke-checks.mjs";

const ATTEMPTS = 6;
const RETRY_DELAY_MS = 5_000;

export async function runSmokeSuite(
  mode,
  {
    environment = process.env,
    fetchImpl = globalThis.fetch,
    attempts = ATTEMPTS,
    retryDelayMs = RETRY_DELAY_MS,
    sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
    output = console.log,
  } = {},
) {
  const waitlistValue = environment.PRODUCTION_WAITLIST_ENABLED;
  if (waitlistValue !== "true" && waitlistValue !== "false") {
    throw new Error("Invalid smoke-check configuration: PRODUCTION_WAITLIST_ENABLED");
  }
  const expectedWaitlistEnabled = waitlistValue === "true";
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      if (mode === "worker") await checkWorker(fetchImpl);
      else if (mode === "pages") await checkPages(expectedWaitlistEnabled, fetchImpl);
      else if (mode === "recovery") await checkRecovery(fetchImpl);
      else throw new Error("Unknown production smoke-check mode");
      output(`Production smoke checks passed: mode=${mode} attempt=${attempt}`);
      return;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(retryDelayMs);
    }
  }
  if (
    lastError instanceof SmokeCheckError &&
    requestIdSchema.safeParse(lastError.requestId).success
  ) {
    throw new Error(`${lastError.message} attempt=${attempts}`);
  }
  throw new Error(
    `Production smoke check failed: check=${mode} status=invalid attempt=${attempts}`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  runSmokeSuite(process.argv[2]).catch((error) => {
    console.error(error instanceof Error ? error.message : "Production smoke checks failed");
    process.exitCode = 1;
  });
}
