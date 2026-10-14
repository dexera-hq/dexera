# Rust portfolio provider

Owner: Dexera maintainers | Reviewed: 2026-10-14

## Objective

Replace the public Portfolio fixture with authenticated Rust reads and a live, local-only
mock provider. Rust owns accounting and analytics; the existing page and Era read the same
account. Preserve the current UI. No wallet, DEX, portfolio database or execution authority.

## Decisions

- A `PortfolioData` port supplies normalized records to provider-independent calculations.
- The mock derives trades from the account and absolute six-hour slots, using the terminal's
  perpetual prices. It exposes 60 days and carries older cash into the opening checkpoint.
- Exact fixed-point amounts cross the wire as decimal strings; times are UTC milliseconds.
- A snapshot and a bounded SSE stream share the query and response models. Updates arrive
  every five seconds, with session checks, cancellation and reconnects.
- `PORTFOLIO_DATA=mock` is local only. An absent provider answers 503, including in production.
- Era's portfolio, positions and latest trade use this service; open orders stay separate.

## Steps and acceptance

- [x] Implement and test accounting, bounded records and deterministic simulation.
- [x] Add session-owned routes, configuration, contracts and the shared client.
- [x] Wire the existing page and Era; remove the public fixture and browser accounting.
- [x] Cover empty, unavailable, expired-session and reconnect paths in the browser.
- [x] Update architecture, provider decision, guides and quality status.
- [x] Run contracts generation, check, build and the affected browser tests.

## Evidence

Before implementation, the four existing Portfolio calculation test files passed: 25 tests.
Their accounting assertions now live in Rust, including a golden comparison against the
archived fixture for all three periods. Rust also covers account isolation, deterministic
reconstruction after inactivity, terminal price agreement, midnight, 60-day rollover, opening
cash, paid fees, independent previous windows, empty/insufficient history, signed rounding,
overflow, asset and waterfall reconciliation, and provider failures.

The public JSON is removed. The archived reference and expected results are under
`apps/api/tests/fixtures/`; the native `portfolio_fixture` example calculates API-shaped test
responses from that reference. This example is not part of either Worker. Browser tests use
those responses for visual edge cases, and separate tests exercise the actual Rust Worker.

| Command                                                                                                                                                                                                           | Local result                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm contracts:generate`                                                                                                                                                                                         | Passed; reviewed OpenAPI, settings, client types and runtime validators.                                                                          |
| `pnpm check`                                                                                                                                                                                                      | Passed: formatting, architecture, docs, contracts, types, 28 harness tests, 30 client tests, 91 web tests, native/wasm Clippy and 183 Rust tests. |
| `pnpm build`                                                                                                                                                                                                      | Passed: native Rust, release API Worker and production Next build.                                                                                |
| `pnpm smoke tests/e2e/portfolio*.spec.ts tests/e2e/terminal.spec.ts --workers=2`                                                                                                                                  | 68 passed, 7 failed, 1 existing mobile mouse-hover case skipped; failures and rerun below.                                                        |
| `pnpm smoke tests/e2e/portfolio-live.spec.ts tests/e2e/portfolio-assets.spec.ts tests/e2e/portfolio-waterfall.spec.ts --grep 'Rust portfolio\|interrupted stream\|asset membership\|animates period' --workers=2` | All 8 passed after corrections, covering the 7 failures plus the desktop animation regression check.                                              |

Together these runs validate all 75 applicable Portfolio/Terminal cases on desktop and mobile.
The real Rust path verifies live snapshots without losing Compare, the metric, scale, search
or drawer; a broken stream retains the view and recovers; revoking the real session redirects
to sign in. Stale responses and malformed events cannot replace the current view. Existing
cases retain keyboard, responsive-layout, empty, error/retry and tooltip coverage. Terminal and
Era browser cases passed in the full affected-suite run.

Initial failures were corrected at their cause:

- OpenAPI needed distinct operation names and an explicit query-only outcome schema.
- The new reference JSON needed repository formatting; checked arithmetic methods were named
  explicitly to satisfy Clippy.
- Browser fixtures used a 12-character asset outside the existing 10-character instrument
  limit. The long-name case now stays within that real contract.
- Drawer assertions now compare rendered text consistently. Session revocation consumes its
  response before navigating, and animation capture starts when the asynchronous data arrives.

Local logs: `/tmp/dexera-portfolio-generation2.log`, `/tmp/dexera-portfolio-check4.log`,
`/tmp/dexera-portfolio-build3.log`, `/tmp/dexera-portfolio-smoke-all.log` and
`/tmp/dexera-portfolio-smoke-recheck.log`. Browser reports, traces and screenshots:
`.artifacts/e2e-2026-10-13T18-32-32.360Z-76384/` (full affected suite) and
`.artifacts/e2e-2026-10-13T18-36-13.659Z-80218/` (corrected cases).

## Remaining boundaries

- Validation is local; no remote CI, merge or deployment is claimed.
- Production has no portfolio provider and deliberately answers 503. The mock cannot be
  enabled outside the local environment.
- The simulation models linear perpetual P&L with a fictional USDC/USD parity of 1. Funding,
  margin, liquidation, external execution deduplication and real wallet/DEX adapters remain
  future work, as described in the [portfolio conventions](../../product/portfolio-demo.md).
- Cold reconstruction is bounded at 65,536 six-hour slots from 2024-01-01. An optional,
  bounded in-memory prefix cache accelerates it without changing results after restart.
  There are no portfolio writes, background tasks or real-funds execution paths.

## Sources

- [Mock providers](../../decisions/0006-mock-providers.md)
- [Portfolio conventions](../../product/portfolio-demo.md)
- [Architecture](../../../ARCHITECTURE.md)
