import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  API_ORIGIN_PLACEHOLDER,
  normalizeApiOrigin,
  staticHeadersFile,
} from "../security-headers.ts";

const sourcePath = fileURLToPath(new URL("../public/_headers", import.meta.url));
const outputPath = fileURLToPath(new URL("../dist/_headers", import.meta.url));
const source = await readFile(sourcePath, "utf8");
const expected = staticHeadersFile(API_ORIGIN_PLACEHOLDER);

if (source !== expected) {
  throw new Error("apps/web/public/_headers is out of sync with the canonical security policy");
}

const apiOrigin = normalizeApiOrigin(process.env.VITE_API_URL ?? "http://localhost:8787");
await writeFile(outputPath, staticHeadersFile(apiOrigin));
