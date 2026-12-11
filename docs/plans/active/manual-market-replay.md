# Manual market replay

Owner: Dexera maintainers | Reviewed: 2026-12-11

## Outcome and dependencies

Replay any terminal market at one-minute resolution, or resume an owned perpetual position immediately before its closing fill. Decisions, historical indicators and simulated accounting share one clock. The trader can compare the settled result and append an observation to the trade's private journal. The simulation has no execution or wallet-writing capability.

The [product context](../../product/context.md), [portfolio conventions](../../product/portfolio.md), [architecture](../../../ARCHITECTURE.md), [frontend guide](../../engineering/frontend.md), [quality record](../../engineering/quality.md) and [Workers budgets](../../engineering/deployment.md#plan-and-budgets) govern this work. [Journal PR #216](https://github.com/dexera-hq/dexera/pull/216) was open at `321c93f`. Consume its owner-scoped, versioned entry contract. Release of observation saving depends on that PR. Keep its branch and the existing notes and tags intact.

## Implementation and acceptance

1. Observe the chart controls and the closed trade drawer. Keep replay separate from the live ticker, persisted drawings, assistant, notifications and portfolio figures.
2. Read a bounded page around the chosen minute via the existing market adapter. Derive contiguous playable intervals from returned closed bars and, for perpetuals, observed hourly settlements. Offer a date change when the requested period has no data. Never bridge a gap or substitute a current rate.
3. Capture the remaining position and realized components before the final close during the ledger fold. Test partial exits, additions, reversals and legacy data. Resolve private records through the authenticated owner.
4. Use a deterministic Rust simulation and a historical chart with keyboard/touch controls. Test cutoff, side, entry, exit, slippage, fees, hourly funding and comparison. Show the actual result only after exiting.
5. Reuse the journal's conditional write for an explicit observation. Confirm preservation of existing notes and tags, account isolation and failure handling.
6. Generate and review contracts. Run repository checks, builds, browser flows and visual QA on desktop and phone in both themes. Record commands, evidence and any limits here and in the PR.

## Operating cost

Use bounded interactive reads through the existing adapters. No scheduled replay job, separate market archive, stream, session table or signing capability. Rate limits cover requests. The existing wallet import is the only producer of position history. The journal remains the only owner of note persistence.
