import { appendFile, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const runsDirectory = path.join(root, ".turbo", "runs");
const cacheDirectory = path.join(root, ".turbo", "cache");

async function newestRun() {
  try {
    const entries = await readdir(runsDirectory, { withFileTypes: true });
    const runs = await Promise.all(
      entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
        .map(async (entry) => {
          const file = path.join(runsDirectory, entry.name);
          return { file, modified: (await stat(file)).mtimeMs };
        }),
    );
    return runs.sort((left, right) => right.modified - left.modified)[0]?.file;
  } catch (error) {
    if (error?.code === "ENOENT") return undefined;
    throw error;
  }
}

async function directorySize(directory) {
  let total = 0;
  try {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name);
      total += entry.isDirectory() ? await directorySize(entryPath) : (await stat(entryPath)).size;
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return total;
}

function seconds(milliseconds) {
  return `${(milliseconds / 1_000).toFixed(2)}s`;
}

function megabytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
}

const runFile = await newestRun();
if (!runFile) {
  console.log("No Turbo run summary was produced.");
  process.exit(0);
}

const run = JSON.parse(await readFile(runFile, "utf8"));
const phases = new Map();

for (const task of run.tasks) {
  const phase = phases.get(task.task) ?? {
    count: 0,
    hits: 0,
    misses: 0,
    start: Number.POSITIVE_INFINITY,
    end: 0,
    taskTime: 0,
  };
  const duration = task.execution.endTime - task.execution.startTime;
  phase.count += 1;
  phase.hits += task.cache.status === "HIT" ? 1 : 0;
  phase.misses += task.cache.status === "MISS" ? 1 : 0;
  phase.start = Math.min(phase.start, task.execution.startTime);
  phase.end = Math.max(phase.end, task.execution.endTime);
  phase.taskTime += duration;
  phases.set(task.task, phase);
}

const cacheSize = await directorySize(cacheDirectory);
const totalDuration = run.execution.endTime - run.execution.startTime;
const lines = [
  "## Turbo validation summary",
  "",
  `- Result: ${run.execution.failed === 0 ? "success" : "failure"}`,
  `- Wall time: ${seconds(totalDuration)}`,
  `- Cache hits: ${run.execution.cached}/${run.execution.attempted}`,
  `- Local Turbo cache: ${megabytes(cacheSize)}`,
  "",
  "| Phase | Tasks | Hits | Misses | Wall span | Summed task time |",
  "| --- | ---: | ---: | ---: | ---: | ---: |",
];

for (const [name, phase] of [...phases].sort(([left], [right]) => left.localeCompare(right))) {
  lines.push(
    `| ${name} | ${phase.count} | ${phase.hits} | ${phase.misses} | ${seconds(phase.end - phase.start)} | ${seconds(phase.taskTime)} |`,
  );
}

const output = `${lines.join("\n")}\n`;
if (process.env.GITHUB_STEP_SUMMARY) {
  await appendFile(process.env.GITHUB_STEP_SUMMARY, output);
} else {
  console.log(output);
}
