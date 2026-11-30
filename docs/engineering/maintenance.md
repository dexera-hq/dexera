# Maintenance

Owner: Dexera maintainers | Reviewed: 2026-11-30

## On each change

Update the affected documentation and its review date after checking the statement against
code or current source material. Link new docs from [the index](../index.md). Promote repeated
review feedback into a precise check when that check can identify a real violation.

`pnpm check:docs` checks local link targets, doc discoverability, owner/review metadata and a
90-day review window. `AGENTS.md` and `README.md` are undated entry points: keep them to the
stable product description and rules, and put changing status in the dated docs. It does not check external URLs or whether a design statement is true.
The weekly CI documentation job exposes stale metadata and broken links. Its last five scheduled
runs up to 2026-11-23 failed; #187 fixed its setup and no scheduled run since has been observed.

## Semantic review checklist

The maintainers own this review. Run monthly and after a significant architecture or product
change. No background agent or paid automation is provisioned by this repository setup.

1. Read AGENTS, architecture, quality and open decisions against current code and commands.
2. Re-run the documented fresh-checkout and browser workflow when it changes.
3. Compare affected Notion requirements and update source dates only after reading them.
4. Find duplicate abstractions, unused dependencies and stale plans with concrete evidence.
5. Record gaps in the debt tracker or a small corrective PR; avoid speculative rewrites.

An agent can use this bounded prompt:

> Review the repository's documented commands, module boundaries and quality claims against
> the current code. Run relevant checks. Report discrepancies with file evidence, and make
> small corrections that preserve behavior. Update review dates only for documents actually
> reviewed. Record unresolved product choices without inventing decisions.

Track delivery completion, regressions, elapsed time and tool/model cost separately if
measuring agent effectiveness. A passing checker is evidence for its specific invariant only.
