import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { checkDocs } from "../../scripts/check-docs.mjs";

test("docs checker catches broken links, unreachable docs and stale review dates", () => {
  const root = mkdtempSync(join(tmpdir(), "dexera-docs-"));
  function put(file, content, metadata = "Owner: Maintainers | Reviewed: 2026-10-01\n") {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `# Doc\n${metadata}${content}`);
  }
  try {
    // AGENTS.md and README.md are undated entry points; other docs need an owner and review date.
    put(
      "AGENTS.md",
      "[readme](README.md) [architecture](ARCHITECTURE.md) [ui](apps/web/UI-SOURCES.md)",
      "",
    );
    put("README.md", "");
    put("ARCHITECTURE.md", "");
    put("apps/web/UI-SOURCES.md", "");
    assert.deepEqual(checkDocs(root, new Date("2026-10-01")), []);
    put("docs/orphan.md", "[missing](missing.md)");
    assert(checkDocs(root, new Date("2026-10-01")).some((x) => x.includes("broken local link")));
    assert(checkDocs(root, new Date("2026-10-01")).some((x) => x.includes("not reachable")));
    assert(checkDocs(root, new Date("2027-02-01")).some((x) => x.includes("stale")));
    assert(!checkDocs(root, new Date("2027-02-01")).some((x) => x.startsWith("AGENTS.md")));
    put("ARCHITECTURE.md", "", "");
    assert(
      checkDocs(root, new Date("2026-10-01")).some((x) => x.startsWith("ARCHITECTURE.md: add")),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
