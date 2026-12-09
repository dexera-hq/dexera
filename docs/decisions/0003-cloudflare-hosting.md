# ADR 0003: Host on Cloudflare Workers

Owner: Dexera maintainers | Reviewed: 2026-11-27

Status: accepted on 2026-10-08 by the owner's request that everything run on Cloudflare and
redeploy automatically when main changes. Supersedes the native Axum/Tokio process in
[ADR 0001](0001-foundation.md); Rust still owns backend behavior.

Amended on 2026-11-27: the `send.usedexera.com` Resend domain never verified because its DNS
records were created one level too high; see [deployment](../engineering/deployment.md).

Amended on 2026-12-09: the account is on Workers Paid and stays inside what it includes
([ADR 0022](0022-workers-paid.md)); the budgets are in
[deployment](../engineering/deployment.md#plan-and-budgets).

## Decision

- **Web:** Next.js runs on a Worker through the OpenNext Cloudflare adapter
  (`@opennextjs/cloudflare`), with static assets served by Workers Assets. Cloudflare's
  Next.js guidance targets Workers rather than Pages, so Pages is not used.
- **API:** the Rust crate compiles to WebAssembly with `workers-rs` (`worker` 0.8, built by
  `worker-build`) and serves the same axum router. It has no public route: the web Worker
  reaches it through the `API` service binding, so Next remains the only ingress.
- **Data:** D1 holds accounts, sign-in codes and sessions. Migrations live in
  `apps/api/migrations` and run before each API deployment.
- **Email:** Resend's HTTP API from the `send.usedexera.com` domain.
- **Delivery:** `.github/workflows/deploy.yml` runs after CI passes on a push to main. It creates
  the D1 database if needed, applies migrations, syncs API secrets, deploys both Workers and
  checks `https://usedexera.com/api/health`, which reports API readiness.
- **Local parity:** `pnpm dev` and the smoke suite run the API Worker in `wrangler dev` with a
  local D1. Rust tests run the router natively against in-memory adapters.

## Consequences

Storage, mail and time sit behind traits, so routes stay testable without Workers. The wasm
target forbids threads, `std::time` and runtime code generation: telemetry uses `web-time`,
logs go to `console.log`, and response validators are compiled when contracts are generated.

R2 holds profile pictures ([ADR 0009](0009-r2-profile-pictures.md)). KV, Queues and Durable
Objects are not used yet. Add them with the first workflow that
needs them. Always-on strategy automation does not fit a request-scoped Worker; its runtime
(Durable Objects, Queues, Containers or another host) stays an open decision.

## References

- [OpenNext for Cloudflare](https://opennext.js.org/cloudflare)
- [workers-rs](https://github.com/cloudflare/workers-rs)
- [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)
- [Service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)
