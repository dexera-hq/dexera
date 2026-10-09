import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function markdownFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? markdownFiles(path) : path.endsWith(".md") ? [path] : [];
  });
}

const UNDATED = new Set(["AGENTS.md", "README.md"]);

export function checkDocs(root, now = new Date()) {
  const files = ["README.md", "AGENTS.md", "ARCHITECTURE.md", "apps/web/UI-SOURCES.md"]
    .map((file) => resolve(root, file))
    .concat(markdownFiles(resolve(root, "docs")));
  const errors = [];
  const graph = new Map();
  for (const file of files) {
    const name = relative(root, file);
    if (!existsSync(file)) {
      errors.push(`${name}: required documentation is missing.`);
      continue;
    }
    const source = readFileSync(file, "utf8");
    const date = source.match(/Reviewed: (\d{4}-\d{2}-\d{2})/)?.[1];
    const reviewed = new Date(`${date}T00:00:00Z`);
    if (UNDATED.has(name)) {
      // Entry points describe the stable product and rules; they carry no review date.
    } else if (
      !/^Owner: .+/m.test(source) ||
      !date ||
      Number.isNaN(reviewed.valueOf()) ||
      reviewed.toISOString().slice(0, 10) !== date
    ) {
      errors.push(
        `${name}: add an Owner and valid Reviewed: YYYY-MM-DD after reviewing the document.`,
      );
    } else if (now - reviewed > 90 * 86400000 || reviewed - now > 86400000) {
      errors.push(
        `${name}: review date is stale or in the future; compare with code and sources before updating it.`,
      );
    }
    const links = [];
    // Only inline local file links are checked; remote URL availability and prose semantics need review.
    for (const match of source.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
      const href = match[1].replace(/^<|>$/g, "").split(/[?#]/)[0];
      if (!href || /^[a-z][a-z\d+.-]*:/i.test(href)) continue;
      const target = resolve(dirname(file), decodeURIComponent(href));
      if (!existsSync(target))
        errors.push(`${name}: broken local link ${href}; fix its target or the link.`);
      links.push(target);
    }
    graph.set(file, links);
  }
  const reachable = new Set();
  function visit(file) {
    if (reachable.has(file)) return;
    reachable.add(file);
    for (const target of graph.get(file) ?? []) visit(target);
  }
  visit(resolve(root, "AGENTS.md"));
  for (const file of files) {
    if (!reachable.has(file))
      errors.push(
        `${relative(root, file)}: not reachable from AGENTS.md; link it from docs/index.md.`,
      );
  }
  const agentFile = resolve(root, "AGENTS.md");
  if (existsSync(agentFile) && readFileSync(agentFile, "utf8").split("\n").length > 100) {
    errors.push("AGENTS.md exceeds 100 lines; move detail into the indexed docs.");
  }
  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkDocs(resolve(import.meta.dirname, ".."));
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else console.log("Documentation links, discoverability, owners and review dates passed.");
}
