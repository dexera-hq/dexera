import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { z } from "zod";

export const ROUTE_ROOTS = {
  landing: ["landing.html"],
  public: ["index.html", "src/pages/waitlist-page.tsx"],
  auth: ["index.html", "src/pages/register-page.tsx"],
  member: ["index.html", "src/components/workspace-layout.tsx", "src/pages/app-page.tsx"],
  admin: ["index.html", "src/components/workspace-layout.tsx", "src/pages/admin-page.tsx"],
};

const METADATA_FILES = new Set([
  ".vite/manifest.json",
  "asset-report.json",
  "_headers",
  "_redirects",
  "index.html",
  "landing.html",
]);
const IMAGE_EXTENSIONS = new Set([".avif", ".gif", ".jpeg", ".jpg", ".png", ".svg", ".webp"]);
const FONT_EXTENSIONS = new Set([".woff2"]);
const jsonRecordSchema = z.record(z.string(), z.json());
const manifestEntrySchema = z.object({
  file: z.string(),
  imports: z.array(z.string()).optional(),
});

function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  const record = jsonRecordSchema.safeParse(value);
  if (!record.success) return value;
  return Object.fromEntries(
    Object.keys(record.data)
      .sort()
      .map((key) => [key, ordered(record.data[key])]),
  );
}

export function collectManifestGraph(manifest, roots) {
  const files = new Set();
  const visited = new Set();
  const visit = (key) => {
    if (visited.has(key)) return;
    const entry = manifestEntrySchema.safeParse(manifest[key]);
    if (!entry.success) {
      throw new Error(`Asset report route references an unknown manifest entry: ${key}`);
    }
    visited.add(key);
    files.add(entry.data.file);
    for (const imported of entry.data.imports ?? []) visit(imported);
  };
  for (const root of roots) visit(root);
  return files;
}

function addSize(target, buffer, compressed) {
  target.rawBytes += buffer.byteLength;
  if (compressed) target.gzipBytes += gzipSync(buffer, { level: 9 }).byteLength;
}

async function emittedFiles(distDirectory) {
  const buffers = new Map();
  const relativeFiles = [];
  for (const entry of await readdir(distDirectory, { recursive: true })) {
    const absolute = path.join(distDirectory, entry);
    if (!(await stat(absolute)).isFile()) continue;
    const relative = entry.split(path.sep).join("/");
    relativeFiles.push(relative);
    buffers.set(relative, await readFile(absolute));
  }
  return { buffers, relativeFiles: relativeFiles.sort() };
}

export async function createAssetReport({ distDirectory, manifest, routeRoots = ROUTE_ROOTS }) {
  const { buffers, relativeFiles } = await emittedFiles(distDirectory);
  const metric = (gzip = false) => (gzip ? { rawBytes: 0, gzipBytes: 0 } : { rawBytes: 0 });
  const metrics = {
    "javascript.entry": metric(true),
    "javascript.shared": metric(true),
    css: metric(true),
    fonts: metric(),
    images: metric(),
    "video.landscape": metric(),
    "video.portrait": metric(),
  };

  const entryKeys = Object.keys(manifest)
    .filter((key) => manifest[key]?.isEntry)
    .sort();
  if (
    entryKeys.length !== 2 ||
    !entryKeys.includes("index.html") ||
    !entryKeys.includes("landing.html")
  ) {
    throw new Error("Asset report expected exactly the app and landing entries");
  }
  for (const key of entryKeys) {
    const file = manifest[key].file;
    const buffer = buffers.get(file);
    if (!buffer) throw new Error(`Asset report could not find emitted entry: ${file}`);
    addSize(metrics["javascript.entry"], buffer, true);
  }

  const appGraph = collectManifestGraph(manifest, ["index.html"]);
  const landingGraph = collectManifestGraph(manifest, ["landing.html"]);
  for (const file of [...appGraph].filter((item) => landingGraph.has(item)).sort()) {
    const buffer = buffers.get(file);
    if (!buffer) throw new Error(`Asset report could not find shared chunk: ${file}`);
    addSize(metrics["javascript.shared"], buffer, true);
  }

  for (const [route, roots] of Object.entries(routeRoots)) {
    const routeMetric = metric(true);
    for (const file of [...collectManifestGraph(manifest, roots)].sort()) {
      const buffer = buffers.get(file);
      if (!buffer) throw new Error(`Asset report could not find route chunk: ${file}`);
      addSize(routeMetric, buffer, true);
    }
    metrics[`route.${route}`] = routeMetric;
  }

  for (const file of relativeFiles) {
    const extension = path.extname(file);
    const buffer = buffers.get(file);
    if (extension === ".js") continue;
    if (extension === ".css") addSize(metrics.css, buffer, true);
    else if (FONT_EXTENSIONS.has(extension)) addSize(metrics.fonts, buffer, false);
    else if (IMAGE_EXTENSIONS.has(extension)) addSize(metrics.images, buffer, false);
    else if (file === "media/dexera-seedance.mp4") {
      addSize(metrics["video.landscape"], buffer, false);
    } else if (file === "media/dexera-seedance-portrait.mp4") {
      addSize(metrics["video.portrait"], buffer, false);
    } else if (!METADATA_FILES.has(file)) {
      throw new Error(`Asset report does not classify emitted file: ${file}`);
    }
  }

  for (const [name, value] of Object.entries(metrics)) {
    if (value.rawBytes === 0) throw new Error(`Asset report category is empty: ${name}`);
  }
  return ordered({ metrics });
}
