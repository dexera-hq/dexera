# Quality status

Owner: Dexera maintainers | Reviewed: 2026-10-01

This document distinguishes checks provided by the foundation from future product evidence.
See the [completed foundation plan](../plans/completed/repository-foundation.md) for the commands
and results verified locally on 2026-10-01. The full `pnpm verify` sequence passed, including
35 tests across the harness, client, proxy, Rust service and browsers.

| Area            | Current coverage                                                    | Next evidence needed                                       |
| --------------- | ------------------------------------------------------------------- | ---------------------------------------------------------- |
| Reproducibility | Runtime pins, lockfiles, frozen install, common scripts             | Remote CI and branch protection after push                 |
| Architecture    | Resolved frontend/package import boundaries and negative tests      | Domain/crate constraints with first product modules        |
| API             | Health HTTP tests, config validation, request IDs, JSON log privacy | Auth, semantics, persistence and provider failure tests    |
| Contracts       | Rust -> OpenAPI -> TS/schema drift check, response validation       | Released API compatibility baseline                        |
| UI              | Built desktop/mobile health smoke and error paths                   | Product flow, accessibility audit and measured performance |
| Runtime         | Isolated ports, busy-port refusal, logs, process cleanup            | Real provider/background-job lifecycle                     |
| Knowledge       | Indexed docs, links, ownership, review age, maintenance guide       | Human/agent semantic review against behavior               |
| Product         | Requirements and open decisions recorded                            | All product behavior remains unimplemented                 |

Future tests should target financial arithmetic/state transitions, owner isolation, no duplicate
orders, deterministic replay, no future-data leakage, sandboxing and failure recovery according
to [the product sources](../product/context.md). Do not add passing placeholder tests for these.
