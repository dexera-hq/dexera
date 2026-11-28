// Decides how much of CI a run needs, so the private repository stays inside GitHub Free's
// Actions minutes. Run by the `scope` job in .github/workflows/ci.yml; see
// docs/engineering/workflow.md. Prints `scope=<full|docs|reused|draft>` and `tree=<hash>` for
// $GITHUB_OUTPUT. Any doubt resolves to `full`. A pull request compares its merge commit with
// the base it merges into (the checkout needs `fetch-depth: 2`); a push compares with `before`.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The jobs whose success markers prove a tree passed each scope. Keep in step with ci.yml. */
export const VERIFYING_JOBS = {
  full: ["check", "smoke-1", "smoke-2"],
  docs: ["docs"],
};

/** Files whose change must run on `main` itself: CI, toolchains and dependency locks. */
const INFRASTRUCTURE = [
  /^\.github\//,
  /^Cargo\.lock$/,
  /^pnpm-lock\.yaml$/,
  /^rust-toolchain\.toml$/,
  /^\.node-version$/,
];

const isDocumentation = (file) => file.startsWith("docs/") || file.endsWith(".md");

/** `docs` when every changed file is documentation, otherwise `full`. */
export function classify(files) {
  return files.length > 0 && files.every(isDocumentation) ? "docs" : "full";
}

/** Whether a push may reuse a pull request's verification of the same tree. */
export function reusable(files) {
  return !files.some((file) => INFRASTRUCTURE.some((pattern) => pattern.test(file)));
}

export function markerName(tree, job) {
  return `verified-${tree}-${job}`;
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function parent() {
  try {
    return git("rev-parse", "HEAD^1");
  } catch {
    return null;
  }
}

function changedFiles(base) {
  if (!base || /^0+$/.test(base)) return null;
  try {
    git("cat-file", "-e", `${base}^{commit}`);
  } catch {
    try {
      git("fetch", "--no-tags", "--depth=1", "origin", base);
    } catch {
      return null;
    }
  }
  return git("diff", "--name-only", base, "HEAD").split("\n").filter(Boolean);
}

async function github(path) {
  const response = await fetch(`${process.env.GITHUB_API_URL}${path}`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!response.ok) throw new Error(`GitHub API ${path} answered ${response.status}`);
  return response.json();
}

/** Whether an unexpired marker from this repository's CI workflow exists for `name`. */
async function markerExists(name) {
  const repository = process.env.GITHUB_REPOSITORY;
  const { artifacts } = await github(
    `/repos/${repository}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=20`,
  );
  for (const artifact of artifacts) {
    if (artifact.expired || artifact.name !== name) continue;
    const run = await github(`/repos/${repository}/actions/runs/${artifact.workflow_run.id}`);
    // A marker counts only from this workflow, run for a branch of this repository.
    if (run.path === ".github/workflows/ci.yml" && run.head_repository?.full_name === repository) {
      return true;
    }
  }
  return false;
}

export async function decide({ event, before, draft }) {
  const tree = git("rev-parse", "HEAD^{tree}");
  if (event === "pull_request" && draft) return { scope: "draft", tree };
  if (event !== "pull_request" && event !== "push") return { scope: "full", tree };
  const files = changedFiles(event === "pull_request" ? parent() : before);
  if (!files) return { scope: "full", tree };
  const scope = classify(files);
  if (event === "push" && reusable(files)) {
    try {
      const found = await Promise.all(
        VERIFYING_JOBS[scope].map((job) => markerExists(markerName(tree, job))),
      );
      if (found.every(Boolean)) return { scope: "reused", tree };
    } catch (error) {
      console.log(`::warning::Could not look up earlier verification: ${error.message}`);
    }
  }
  return { scope, tree };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await decide({
    event: process.env.EVENT_NAME,
    before: process.env.BEFORE_SHA,
    draft: process.env.DRAFT === "true",
  });
  const notes = {
    full: "Running every check.",
    docs: "Only documentation changed: running the documentation checks.",
    reused: `A pull request already verified tree ${result.tree}: reusing its result.`,
    draft: "Draft pull request: checks run when it is marked ready for review.",
  };
  console.log(`::notice::${notes[result.scope]}`);
  const output = `scope=${result.scope}\ntree=${result.tree}\n`;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
  else process.stdout.write(output);
}
