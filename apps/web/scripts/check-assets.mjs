import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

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

function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, ordered(value[key])]),
  );
}

export function collectManifestGraph(manifest, roots) {
  const files = new Set();
  const visited = new Set();
  const visit = (key) => {
    if (visited.has(key)) return;
    const entry = manifest[key];
    if (!entry || typeof entry.file !== "string") {
      throw new Error(`Asset report route references an unknown manifest entry: ${key}`);
    }
    visited.add(key);
    files.add(entry.file);
    for (const imported of entry.imports ?? []) visit(imported);
  };
  for (const root of roots) visit(root);
  return files;
}

function addSize(target, buffer, compressed) {
  target.rawBytes += buffer.byteLength;
  if (compressed) target.gzipBytes += gzipSync(buffer, { level: 9 }).byteLength;
}

export function recommendedBudget(metric) {
  const roundKiB = (value) => Math.ceil((value * 1.05) / 1024) * 1024;
  return Object.fromEntries(
    Object.entries(metric)
      .filter(([name]) => name.endsWith("Bytes"))
      .map(([name, value]) => [name, roundKiB(value)]),
  );
}

export async function createAssetReport({ distDirectory, manifest, routeRoots = ROUTE_ROOTS }) {
  const entries = await readdir(distDirectory, { recursive: true });
  const buffers = new Map();
  const relativeFiles = [];
  for (const entry of entries) {
    const absolute = path.join(distDirectory, entry);
    if ((await stat(absolute)).isFile()) {
      const relative = entry.split(path.sep).join("/");
      relativeFiles.push(relative);
      buffers.set(relative, await readFile(absolute));
    }
  }
  relativeFiles.sort();

  const metric = (gzip = false) => ({ rawBytes: 0, ...(gzip ? { gzipBytes: 0 } : {}) });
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

export function enforceBudgets(report, configuration) {
  if (!configuration || typeof configuration !== "object" || !configuration.budgets) {
    throw new Error("Asset budget configuration is malformed");
  }
  const failures = [];
  const metricNames = Object.keys(report.metrics);
  if (
    JSON.stringify(Object.keys(configuration.budgets).sort()) !== JSON.stringify(metricNames.sort())
  ) {
    throw new Error("Asset budget keys must exactly match reported metrics");
  }
  for (const name of metricNames.sort()) {
    const actual = report.metrics[name];
    const budget = configuration.budgets[name];
    if (
      !budget ||
      JSON.stringify(Object.keys(budget).sort()) !== JSON.stringify(Object.keys(actual).sort())
    ) {
      throw new Error(`Asset budget shape is malformed: ${name}`);
    }
    for (const [measurement, value] of Object.entries(actual)) {
      const maximum = budget[measurement];
      if (!Number.isSafeInteger(maximum) || maximum <= 0) {
        throw new Error(`Asset budget must be a positive integer: ${name}.${measurement}`);
      }
      if (value > maximum) failures.push(`${name}.${measurement}: ${value} > ${maximum}`);
    }
  }
  if (failures.length > 0) {
    const recommendations = Object.fromEntries(
      metricNames.sort().map((name) => [name, recommendedBudget(report.metrics[name])]),
    );
    throw new Error(
      `Asset budgets exceeded:\n${failures.join("\n")}\nReviewed 5% ceilings:\n${JSON.stringify(recommendations, null, 2)}`,
    );
  }
}

export async function checkAssets(
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
) {
  const distDirectory = path.join(root, "dist");
  const manifest = JSON.parse(
    await readFile(path.join(distDirectory, ".vite", "manifest.json"), "utf8"),
  );
  const configuration = JSON.parse(await readFile(path.join(root, "asset-budgets.json"), "utf8"));
  const report = await createAssetReport({ distDirectory, manifest });
  enforceBudgets(report, configuration);
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  await writeFile(path.join(distDirectory, "asset-report.json"), serialized);
  process.stdout.write(`Production asset report\n${serialized}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  checkAssets().catch((error) => {
    console.error(error instanceof Error ? error.message : "Asset report failed");
    process.exitCode = 1;
  });
}
