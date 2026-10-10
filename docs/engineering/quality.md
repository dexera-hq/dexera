# Quality status

Owner: Dexera maintainers | Reviewed: 2026-10-10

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
