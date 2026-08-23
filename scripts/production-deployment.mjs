import { pathToFileURL } from "node:url";

import {
  captureBookmark,
  captureTargets,
  recordDeployment,
  rollback,
  summarize,
} from "./production-deployment-operations.mjs";
import { validateProductionConfiguration } from "./production-deployment-state.mjs";

export async function runProductionDeployment({
  args = process.argv.slice(2),
  environment = process.env,
} = {}) {
  const [command, ...rest] = args;
  if (command === "validate-config") validateProductionConfiguration(environment);
  else if (command === "capture-targets") await captureTargets(environment);
  else if (command === "capture-bookmark") await captureBookmark(environment);
  else if (command === "record-deployment") await recordDeployment(rest[0], rest[1], environment);
  else if (command === "rollback") await rollback(rest[0], environment);
  else if (command === "summarize") await summarize(environment);
  else throw new Error("Unknown production deployment command");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  runProductionDeployment().catch((error) => {
    console.error(error instanceof Error ? error.message : "Production deployment command failed");
    process.exitCode = 1;
  });
}
