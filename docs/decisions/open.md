# Open decisions

Owner: Dexera maintainers | Reviewed: 2026-10-10

| Decision                       | Evidence required before choosing                                                               |
| ------------------------------ | ----------------------------------------------------------------------------------------------- |
| First product slice            | Agreed user outcome and bounded fixture-based acceptance criteria                               |
| Always-on workload runtime     | Durable Objects, Queues, Containers or another host for automation, with costs and recovery     |
| Database beyond auth           | Whether D1 fits portfolio and market data: size, query model, backup/restore and tenancy        |
| Historical data and artifacts  | Licenses, history depth, freshness, volume and replay access patterns                           |
| Own chart component            | Drawings, indicators and synchronized watchlists beyond the interim renderer (ADR 0007)         |
| Market data provider           | Coverage, licence, history depth, latency and cost for the `MarketData` port                    |
| DEXs and wallets               | Spot/perp/order coverage, test environment, signing, revocation and reconciliation              |
| Risk controls                  | Atomic amount/loss limits, concurrent exposure, stop behavior and failure semantics             |
| Strategy runtime               | Language, sandbox escape/resource tests, network isolation and reproducibility                  |
| Durable jobs                   | App-closed execution, restart recovery, scheduling, subscription expiry and deployment behavior |
| Passkeys, SSO and billing      | WebAuthn and OAuth providers, entitlements, billing provider and costs                          |
| AI provider and context policy | Source quality, privacy, data transmission/retention, latency and budget for `Assistant`        |
| News ingestion                 | Sources, licences and storage for evidence the assistant cites                                  |

Hosting on Cloudflare Workers with D1 ([ADR 0003](0003-cloudflare-hosting.md)), Arc for UI
([ADR 0004](0004-ui-library.md)) and email code sign in ([ADR 0005](0005-email-code-auth.md))
were decided on 2026-10-08. Mock providers inside the API ([ADR 0006](0006-mock-providers.md))
and Lightweight Charts as the interim chart renderer ([ADR 0007](0007-interim-chart-library.md))
were decided on 2026-10-09. Usernames with password sign in
([ADR 0008](0008-usernames-and-passwords.md)) and R2 for profile pictures
([ADR 0009](0009-r2-profile-pictures.md)) were decided on 2026-10-10. Queues, KV, Python and
Hyperliquid remain candidates. No job
queue, vendor SDK or infrastructure resource is created speculatively. Add a numbered ADR when
a concrete workflow resolves a row.
