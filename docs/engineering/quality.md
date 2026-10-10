# Quality status

Owner: Dexera maintainers | Reviewed: 2026-10-11

This document distinguishes current evidence from future product evidence. The commands and
results for the Cloudflare, landing page and sign in work are recorded in
[its plan](../plans/active/cloudflare-landing-auth.md).

| Area            | Current coverage                                                                                                                                                                                     | Next evidence needed                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Reproducibility | Runtime pins, lockfiles, frozen install, wasm target, pinned worker-build                                                                                                                            | Remote CI and branch protection                               |
| Architecture    | Resolved frontend/package import boundaries and negative tests                                                                                                                                       | Domain/crate constraints as modules grow                      |
| API             | Auth flows (sign up, codes, passwords), limits, expiry, outages and config tests; request IDs; log privacy                                                                                           | D1 and R2 adapter tests beyond the local smoke path           |
| Market data     | Mock determinism, candle invariants, paging, stream/history agreement, bounds                                                                                                                        | Real provider adapter and freshness checks                    |
| Assistant       | Session required, request limits, citations match references, signal refusal                                                                                                                         | Real model evaluation and abuse rate limits                   |
| Chat            | Private room isolation, join refusal and limits, paging, streams by revision, edits, deletions, replies, reactions, typing, outages, usernames and pictures, the simulation's determinism and claims | Load test of stream polling, moderation, reaction rate limits |
| Pictures        | Type and size checks, object replaced and deleted, unserved once replaced, outages                                                                                                                   | Sweeping orphaned R2 objects, settings UI                     |
| Contracts       | Rust -> OpenAPI and settings -> TS types/constants/validators drift check                                                                                                                            | Released API compatibility baseline                           |
| UI              | Desktop and reduced-motion phone smoke for landing, sign up, password and code sign in, status, terminal, chat                                                                                       | Accessibility audit and measured performance                  |
| Runtime         | Local Workers with D1, isolated ports, logs, process cleanup                                                                                                                                         | Remote deployment and post-deploy evidence                    |
| Delivery        | Deploy script unit tests and dry-run bundles                                                                                                                                                         | A first successful production deploy                          |
| Knowledge       | Indexed docs, links, ownership, review age, maintenance guide                                                                                                                                        | Human/agent semantic review against behavior                  |
| Product         | Waitlist, accounts, terminal on simulated data with a mock assistant                                                                                                                                 | Real data, trading, portfolio and backtests                   |

Real Resend delivery, the production D1 and the production R2 bucket have not been exercised
from this repository yet, and Argon2id's CPU time has been measured only in local `workerd`.
Future tests should target financial arithmetic/state transitions, owner isolation, no duplicate
orders, deterministic replay, no future-data leakage, sandboxing and failure recovery according
to [the product sources](../product/context.md). Do not add passing placeholder tests for these.

## Portfolio demonstration (2026-10-11)

The [Portfolio demo](../product/portfolio-demo.md) has eleven arithmetic/validation tests,
including independent reconciliation of every daily observation, and five browser scenarios
on desktop and reduced-motion phones. They cover periods, composite filters, sorting, detail
fees, keyboard focus, authenticated navigation, loading, malformed/unavailable sources, retry,
empty records, absent positions/trades and long notes. Widths 390, 768, 1024 and 1440px and
light/blue and dark/neutral are checked. The full command record is in the
[plan](../plans/completed/portfolio-demo.md). Repository checks and production builds pass, and
the original full local browser suite passed all 52 tests (desktop and phone emulation).
The [analytics extension](../plans/completed/portfolio-analytics.md) passes `pnpm check`, the
Next production build and all 10 targeted Portfolio browser tests. It adds net profit-factor
and payoff calculations, gross-to-net waterfall reconciliation, hedge-preserving exposure,
dimension totals, shared chart dates, KPI keyboard return and contributor-to-trade navigation.
Screenshots cover the new blocks and both existing themes. The full non-Portfolio browser
suite was not repeated for this frontend-only extension.

This is evidence for an interface over fictional records. Real portfolio accounting, imports,
deduplication, owner isolation and live-source freshness remain unimplemented. No API contract
or database migration is added by this screen.
