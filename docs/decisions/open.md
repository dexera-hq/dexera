# Open decisions

Owner: Dexera maintainers | Reviewed: 2026-10-01

| Decision                       | Evidence required before choosing                                                               |
| ------------------------------ | ----------------------------------------------------------------------------------------------- |
| First product slice            | Agreed user outcome and bounded fixture-based acceptance criteria                               |
| Hosting, including Cloudflare  | Native Rust/Next compatibility, always-on workload, costs, regions and recovery                 |
| Application database           | Ownership/query model, migrations, backup/restore, deletion and tenancy                         |
| Historical data and artifacts  | Licenses, history depth, freshness, volume and replay access patterns                           |
| Chart library                  | Interaction requirements, phone performance, features and license                               |
| DEXs and wallets               | Spot/perp/order coverage, test environment, signing, revocation and reconciliation              |
| Risk controls                  | Atomic amount/loss limits, concurrent exposure, stop behavior and failure semantics             |
| Strategy runtime               | Language, sandbox escape/resource tests, network isolation and reproducibility                  |
| Durable jobs                   | App-closed execution, restart recovery, scheduling, subscription expiry and deployment behavior |
| Identity and billing           | Ownership boundaries, session security, entitlements and provider costs                         |
| AI provider and context policy | Source quality, privacy, data transmission/retention, latency and budget                        |

Cloudflare, D1, R2, Python and Hyperliquid appear as candidates in Notion. None is selected by
this scaffold. No database migrations, job queue, vendor SDK or infrastructure resources are
created speculatively. Add a numbered ADR when a concrete workflow resolves a row.
