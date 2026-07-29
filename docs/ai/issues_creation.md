# AI guide for creating the next GitHub issues

## Purpose

Use this guide when asked to create Dexera's next batch of GitHub issues. Produce a dependency-safe,
ordered implementation plan of about 20 small issues. The plan must move one coherent product workflow
forward, expose useful behavior early, and leave enough context for the next agent to continue without
reconstructing earlier runs.

This is a procedure for creating issues, not a fixed roadmap. Do not copy an old batch or invent work
from this document. Reconcile the canonical product context, GitHub, and the repository at the start of
every run.

## Required result

Unless the request sets a different batch size, create 20 issues. A slightly smaller batch is better
than padding the plan with speculative work, but explain why the batch is short in the run record.

The created issues must satisfy all of these properties:

- Their displayed plan order is unambiguous.
- An engineer who takes issues in that order is never blocked by an issue later in the batch.
- Every issue is independently reviewable and should normally fit in one focused pull request.
- The batch delivers user-visible or operator-visible value in small increments rather than building
  a long horizontal layer.
- When an issue introduces a backend capability, the next issue, or at most the one after it, consumes
  that capability in the web experience or another real workflow.
- Acceptance criteria describe observable behavior, relevant failure and stale states, and the
  narrowest deterministic tests.
- Existing issues and completed work are not duplicated.
- The run record at the end of this file is reconciled and updated.

## Sources and precedence

Read these sources before selecting work:

1. `AGENTS.md` for repository boundaries and required gates.
2. `docs/ai/product.md` and its canonical Notion links for accepted product intent, roadmap priority,
   metrics, data policy, and architecture decisions.
3. Open and recently closed GitHub issues, merged and open pull requests, and active milestones for
   work status, dependencies, and duplication checks.
4. The current implementation, versioned contracts, migrations, tests, fixtures, and recent Git
   history for actual behavior.
5. The run record in this file as a continuity aid only.

When sources disagree, do not silently choose one. Treat accepted Notion decisions and ADRs as the
source of product and architecture intent, versioned contracts as the source of external and
persisted boundaries, and the implementation as the source of current behavior. Record the conflict
and omit affected issues until it is resolved. The run record can be stale and never overrides a
canonical source or observed repository state.

Do not assume a vendor, model, field-level SLA, production resource, or architecture decision that is
not already approved. If the roadmap requires such a decision, create the smallest decision or
research issue first, with a concrete decision artifact and exit criteria. Do not disguise an
unresolved decision as an implementation issue.

## Workflow for every issue-creation run

### 1. Reconcile the previous run

Before drafting new work:

- Read the run record at the end of this file.
- Inspect all issues recorded as created, open, or completed. Confirm their current GitHub state and
  linked pull requests.
- Search GitHub for semantically similar open and closed issues, not only exact title matches.
- Inspect changes merged since `Last reconciled commit` and summarize the behavior now available.
- Correct stale statuses, renamed issues, superseded work, and invalid assumptions in the run record.
- Identify the first unfinished product outcome, not merely the first unchecked historical item.

If GitHub, Notion, or another required source is unavailable, do not create issues based on guesses.
Report which source could not be reconciled and leave a concise attempted-run entry in the run record.

### 2. Choose one planning horizon

Choose the highest-priority coherent workflow that is approved but not implemented. Define a one- or
two-sentence batch outcome before decomposing it. Prefer completing a thin end-to-end slice of the
research loop over partially advancing several unrelated workstreams.

Respect Dexera's boundaries while planning:

- `apps/web` remains a static App Router client with no server-only secrets.
- `workers/app` owns `/api/*`, Cloudflare bindings, schedules, queues, validation, and adapters.
- `crates/market-core` owns portable deterministic computation and has no networking, filesystem,
  database, async-runtime, or Cloudflare dependencies.
- `contracts` owns external and persisted boundaries; generated files are never edited directly.
- D1 migrations are append-only after production use.
- Fixtures remain deterministic and licensed-safe.

Keep personalized advice, broker connectivity, trade execution, a public market-data API, and other
explicit product exclusions out of the batch.

### 3. Decompose into vertical increments

Build the smallest sequence that proves value as it grows. A common increment is:

1. Define or extend the narrow versioned boundary only if the behavior needs one.
2. Implement deterministic domain behavior and validation.
3. Expose it through the Worker route or job.
4. Consume it immediately in the static web client or an operator-observable workflow.
5. Add the next meaningful state, such as empty, stale, partial, conflicting, or unavailable data.

This is a decision pattern, not a mandatory five-issue template. Combine steps when the result still
fits one focused pull request. Split a step when it crosses distinct review or risk boundaries.

Every enabling issue needs a named **return issue**: the earliest later issue that uses the new
capability in a real workflow. Place that return directly after the enabling issue whenever possible.
For example, a new read route should normally be followed by a web integration that renders its
success and failure states. Avoid sequences such as all contracts, then all storage, then all APIs,
then all UI; they delay feedback and create integration risk.

Infrastructure-only work is allowed when it is required for the selected outcome. State the user or
operator capability it unlocks and ensure its return issue appears within the next two positions.

### 4. Prove the dependency order

Draft the entire batch before publishing any issue. For each draft, list its prerequisites and classify
each one as:

- already present in the default branch;
- completed by an existing closed issue or merged pull request; or
- introduced by an earlier issue in this batch.

No issue may depend on a later issue, unspecified future work, an unapproved decision, unavailable
credentials, or an unprovisioned production resource. Use deterministic fakes and licensed-safe
fixtures when an approved adapter boundary can be implemented before vendor selection or provisioning.
Do not claim real integration behavior from a fake.

Walk the proposed order from first to last as if only earlier issues were complete. If an issue cannot
start in that scenario, reorder it, add the missing prerequisite earlier, or remove it from the batch.

Parallelizable issues may share the same prerequisites, but still assign them a stable total order so
the default execution path is clear. Do not add artificial dependencies merely to force linearity.

### 5. Check issue size and quality

Each issue must have one primary outcome and a bounded surface. Split an issue when it combines
independently useful outcomes, unrelated packages, multiple routes or screens, a broad refactor with a
feature, or implementation plus an unresolved product decision.

An issue is too small when it produces no independently verifiable behavior and exists only as a
mechanical fragment of the next issue. Merge such fragments unless a contract, migration, security, or
high-risk computation boundary needs isolated review.

Do not use vague scopes such as “build the backend,” “add tests,” “improve UX,” or “handle errors.”
Name the exact behavior, boundary, states, and proof of completion.

### 6. Publish safely

Search for duplicates again immediately before creation. Create issues in plan order so their GitHub
numbers usually reinforce the sequence, but never rely on issue numbers alone. Put `Plan order: NN of
TT` near the top of every body and link concrete prerequisite and return issues once their numbers are
known.

If issue creation is interrupted, do not recreate issues that already succeeded. Reconcile the partial
batch, continue from the first missing draft, and note the interruption in the run record.

After creation, read back every issue from GitHub and verify its title, body, labels, milestone, links,
and order. Fix omissions before declaring the run complete.

### 7. Update durable continuity

Update the run record in this file in the same pull request or change set as any planning-document
update. If the task only authorizes GitHub issue creation and not repository changes, report the exact
run-record patch needed instead of pretending it was persisted.

Record facts compactly. Link issues and pull requests rather than copying their full bodies. Keep the
current snapshot complete, but retain only concise historical batch summaries so this file does not
become a second roadmap.

## Required issue body

Use this structure for every issue, adapting labels to those that actually exist in the repository:

```markdown
## Plan position

Plan order: NN of TT
Batch: <short stable batch name>

## Outcome

<One observable result and why it matters to the selected product workflow.>

## Context

<Current behavior, relevant approved decision, and links to source context.>

## Scope

- <Specific behavior or artifact>
- <Relevant success, empty, stale, unavailable, or failure state>
- <Narrow deterministic test or contract proof>

## Acceptance criteria

- [ ] <Externally observable, objectively verifiable criterion>
- [ ] <Boundary, provenance, freshness, uncertainty, security, or accessibility criterion>
- [ ] <Tests that demonstrate the behavior and important failure state>
- [ ] `pnpm format` and `pnpm check` pass
- [ ] `pnpm run ci` passes before handoff

## Dependencies

- Requires: <"none", an existing capability, or earlier issue link(s)>
- Enables: <later issue link(s) or named outcome>
- Return issue: <earliest issue that consumes this capability, or "this issue is itself user-visible">

## Non-goals

- <Adjacent behavior intentionally excluded>
- <Premature vendor, architecture, or product choice intentionally excluded>

## Implementation boundaries

<Affected packages and constraints that are important enough to prevent an invalid implementation.
Avoid prescribing incidental code structure.>
```

Add `pnpm contracts:generate` when contract sources change and `pnpm db:validate` when migrations
change. Do not weaken the repository-wide gates. Include accessibility criteria for interactive UI,
versioned safe errors for untrusted boundaries, and freshness, uncertainty, provenance, and non-color
status cues wherever they apply.

## Batch-level validation checklist

Before reporting success, confirm:

- [ ] The batch outcome maps to accepted product context and the current roadmap priority.
- [ ] Open issues, recently completed issues, merged work, and the implementation were reconciled.
- [ ] The batch contains about 20 issues without filler.
- [ ] Titles describe outcomes and do not duplicate existing work.
- [ ] Every prerequisite is already complete or appears earlier in the displayed order.
- [ ] Every backend or infrastructure enabler has a return issue within the next two positions whenever
      possible.
- [ ] The sequence yields demonstrable value several times, not only in the final issue.
- [ ] Every issue is focused, independently reviewable, and has objective acceptance criteria and
      explicit non-goals.
- [ ] Contract generation, migration validation, deterministic testing, failure states, accessibility,
      security, licensing, and provenance requirements are assigned where relevant.
- [ ] All created issues were read back and their cross-links and metadata were verified.
- [ ] The run record below reflects the final GitHub state and current default-branch implementation.

## Run record

The record is a cache for continuity, not a source of truth. Reconcile it at the start and end of every
issue-creation run. Use UTC dates and default-branch commit hashes. Keep `Current implementation
summary` to the behavior that materially affects future planning.

### Current planning snapshot

- Last reconciled at: 2026-07-29
- Last reconciled commit: `8619872`
- Active batch: none
- Next planning frontier: select the highest-priority approved Forex MVP workflow after reconciling
  the canonical Roadmap and GitHub.
- Known blockers or unresolved decisions: none recorded; canonical sources still need reconciliation
  before the first issue batch.

### Current implementation summary

- The buildable foundation is present: a static fixture-backed web shell, a same-origin Worker health
  endpoint, Cloudflare environment shapes, versioned contracts, deterministic Rust/WASM smoke
  computation, initial D1 and R2 conventions, licensed-safe fixtures, and repository-wide gates.
- No live providers, accounts, production resources, explanations, alerts, digests, or reconciliation
  workflow are implemented.
- Product roadmap work is intentionally not duplicated in this repository; the canonical Notion
  Roadmap must be checked before selecting the next slice.

### Issue batches

No issue-creation batch has been recorded yet.

For each future run, replace that sentence or append one compact entry in this format:

```markdown
#### YYYY-MM-DD — <batch name>

- Batch outcome: <one sentence>
- Created: <ordered issue-number range or explicit links>
- Completed before this run: <issue/PR links and resulting behavior, or "none">
- Carried forward: <open issue links that remain relevant, or "none">
- Superseded or closed without implementation: <links and reason, or "none">
- Decisions and assumptions: <canonical links and concise notes>
- Verification: <duplicate search, dependency walk, and read-back result>
- Next frontier: <first unfinished outcome for the next run>
```

When a later run makes an old entry inaccurate, preserve the historical statement and put the
corrected current state in the new entry and current snapshot. Do not silently rewrite history.
