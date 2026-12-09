# Open decisions

Owner: Dexera maintainers | Reviewed: 2026-12-08

| Decision                       | Evidence required before choosing                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| First product slice            | Agreed user outcome and bounded fixture-based acceptance criteria                                                        |
| Always-on workload runtime     | Durable Objects, Queues, Containers or another host for automation, with costs and recovery                              |
| Database beyond auth           | Whether D1 fits market data (portfolio: ADR 0018): size, query model, backup/restore, tenancy and the free plan's writes |
| Historical data and artifacts  | Licenses, history depth beyond `lean` (free plan, ADR 0011), freshness, volume and replay access patterns                |
| Chart drawings across devices  | An API store for drawings and chart settings per account, and its size limits (ADR 0010)                                 |
| User-written chart indicators  | Where code from strategies or the marketplace computes (a worker sandbox), its limits and what it may read (ADR 0010)    |
| More market data venues        | Coverage beyond Hyperliquid, deeper history and a fan-out if shared IPs hit its limits, within D1's free writes          |
| DEXs and wallets               | Orders, test environment, signing, revocation and reconciliation; reading is ADR 0018                                    |
| Risk controls                  | Atomic amount/loss limits, concurrent exposure, stop behavior and failure semantics                                      |
| Strategy runtime               | Language, sandbox escape/resource tests, network isolation and reproducibility                                           |
| Durable jobs                   | App-closed execution, restart recovery, scheduling, subscription expiry and deployment behavior                          |
| Passkeys, SSO and billing      | WebAuthn and OAuth providers, entitlements, billing provider and costs                                                   |
| AI provider and context policy | Source quality, privacy, data transmission/retention, latency and budget for `Assistant`                                 |
| Repository license             | Whether and how to license the public repository; it has no license file                                                 |
| Required approvals on `main`   | How many the ruleset requires: 0 on 2026-11-30, and the owner is about to change it                                      |
| JEV classification             | What JEV is, its inputs and outputs, and how it replaces `KeywordClassifier` (ADR 0019)                                  |
| Rewriting news with a model    | A source's written consent to rewrite its text, a model, its cost and what it may read (ADR 0019)                        |
| More intelligence sources      | Licences, cadence and rows a day for the ranked future sources of ADR 0020 (funding history first)                       |
| Crediting positioning's source | Whether to acknowledge the CFTC on the page, which it asks for but does not require (ADR 0020)                           |
| ECB and BoJ calendar dates     | Their terms ask to be cited as the source: show them with a credit, or keep them out (ADR 0020)                          |
| Combined outlook direction     | Whether Markets shows a lean per market from the outlook's rules, or its factors only (ADR 0020)                         |

Hosting on Cloudflare Workers with D1 ([ADR 0003](0003-cloudflare-hosting.md)), Arc for UI
([ADR 0004](0004-ui-library.md)) and email code sign in ([ADR 0005](0005-email-code-auth.md))
were decided on 2026-10-08. Mock providers inside the API ([ADR 0006](0006-mock-providers.md))
and Lightweight Charts as the interim chart renderer ([ADR 0007](0007-interim-chart-library.md))
were decided on 2026-10-09. Usernames with password sign in
([ADR 0008](0008-usernames-and-passwords.md)) and R2 for profile pictures
([ADR 0009](0009-r2-profile-pictures.md)) were decided on 2026-10-10, and Dexera's own canvas chart
([ADR 0010](0010-own-chart.md)), replacing Lightweight Charts, on 2026-10-11. Hyperliquid became the market data provider on 2026-11-28
([ADR 0011](0011-hyperliquid-market-data.md)), and the same day Dexera stayed on Cloudflare's free
plan, which caps D1 at 100,000 rows written a day for the whole account. Passwords were turned off
on 2026-11-29 because a hash exceeds that plan's CPU limit
([ADR 0012](0012-passwords-off-on-free-plan.md)). Also on 2026-11-29 came Skullet for loading states
([ADR 0013](0013-skullet-loading.md)), changing usernames ([ADR 0014](0014-account-settings.md)) and
market logos ([ADR 0015](0015-market-logos.md)). News ingestion, starting with investingLive's
feed, was decided on 2026-12-07 ([ADR 0019](0019-news-ingestion.md)), and positioning, seasonality, the calendar and
an outlook per market on 2026-12-08 ([ADR 0020](0020-market-context-sources.md)). Queues, KV and Python remain candidates. No job
queue, vendor SDK or infrastructure resource is created speculatively. Add a numbered ADR when
a concrete workflow resolves a row.
