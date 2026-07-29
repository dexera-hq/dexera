# Development iterations

This file records Dexera's completed implementation history and single next change.

Select product intent from [Product](https://app.notion.com/p/3ab4f197ad5d8047bf52f0389c1eee68),
delivery order from [Roadmap](https://app.notion.com/p/3ab4f197ad5d81b39bb0c6884c7e492f),
and technical intent from
[Engineering](https://app.notion.com/p/3ab4f197ad5d80c5b1eed3c1ad3c5021). GitHub Issues contain executable
work; this tracker is only a handoff and history aid.

## Rules

An iteration is one issue-backed product, fix, or refactor outcome, normally delivered by one
short-lived branch and pull request. It must be independently reviewable, verifiable, and revertible
and include all required tests, contracts, migrations, generated artifacts, and durable documentation.
Split independently valuable outcomes; tracker-only edits are not iterations.

Before selecting work:

1. Confirm that a GitHub issue defines behavior and acceptance criteria.
2. Check the canonical Notion pages above and relevant accepted ADRs.
3. Inspect contracts and implementation; this tracker is not a source of product behavior.
4. Choose the smallest buildable, testable vertical slice.
5. Exclude advice, execution, public market-data API behavior, and unrelated work.

Keep one **Next iteration** containing the outcome, essential acceptance criteria, expected
Conventional Commit title, and exclusions in two to five sentences. Use `Not selected` rather than
inventing work.

## Completion format

After merge, move the entry to **Completed iterations**:

```text
- I-002 | YYYY-MM-DD | commit abc1234 | PR #123 | Delivered behavior.
- I-003 | REFACTOR | YYYY-MM-DD | commit def5678 | PR #124 | Delivered refactor.
```

Use the merge commit when available, otherwise the commit on `main`. Preserve entries and ordering.
After each complete block of 30, move entries unchanged to `iteration-archive.md`, replace them here
with a linked range summary, and keep later entries active. Create the archive only when needed.

Update this versioned tracker in the related implementation pull request when practical; avoid a
bookkeeping-only commit unless correcting the tracker is the intended change.

## Completed iterations

- I-001 | 2026-07-29 | commit 49ed188 | PR #2 | Established the pinned pnpm/TypeScript and Rust/WASM
  monorepo, static web shell, same-origin Worker and Cloudflare bindings, versioned contracts,
  deterministic fixtures and computation, D1 foundation, accessibility coverage, and quality gates.

## Next iteration

### Not selected

Select the next slice from an executable GitHub issue and the current gated Roadmap. Do not bypass
active discovery or data-vendor, licensing, and legal dependencies.
