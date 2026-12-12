# Open decisions

Owner: Dexera maintainers | Reviewed: 2026-12-12

| Decision                       | Evidence required before choosing                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| First product slice            | Agreed user outcome and bounded fixture-based acceptance criteria                                                        |
| Always-on workload runtime     | Durable Objects, Queues, Containers or another host for automation, with costs and recovery                              |
| Database beyond auth           | Whether D1 fits market data (portfolio: ADR 0018): size, query model, backup/restore, tenancy and the budgets (ADR 0022) |
| Historical data and artifacts  | Licenses, history depth beyond `lean` (ADR 0011, now unblocked), freshness, volume and replay access patterns            |
| Chart drawings across devices  | An API store for drawings, chart settings and Intelligence's layout per account, and its size limits (ADR 0010, 0027)    |
| User-written chart indicators  | Where code from strategies or the marketplace computes (a worker sandbox), its limits and what it may read (ADR 0010)    |
| More market data venues        | Coverage beyond Hyperliquid and deeper history, within the D1 budget; shared IPs are ADR 0026 (proposed)                 |
| DEXs and wallets               | Orders, test environment, signing, revocation and reconciliation; reading is ADR 0018                                    |
| Risk controls                  | Atomic amount/loss limits, concurrent exposure, stop behavior and failure semantics                                      |
| Strategy runtime               | Language, sandbox escape/resource tests, network isolation and reproducibility                                           |
| Durable jobs                   | App-closed execution, restart recovery, scheduling, subscription expiry and deployment behavior                          |
| Passkeys, SSO and billing      | WebAuthn and OAuth providers, entitlements, billing provider and costs                                                   |
| AI provider and context policy | A paid, zero-retention provider for `Assistant`'s personal data and its cost; roles and free models are ADR 0029         |
| Repository license             | Whether and how to license the public repository; it has no license file                                                 |
| Required approvals on `main`   | How many the ruleset requires: 0 on 2026-11-30, and the owner is about to change it                                      |
| Models on in production        | A trial with the owner's key (agreement, latency) and whether to buy 10 credits (ADR 0029)                               |
| Rewriting news with a model    | A source's written consent to rewrite its text; the model, its cost and what it reads are ADR 0029                       |
| More intelligence sources      | Licences, cadence and rows a day for the ranked future sources of ADR 0020 after funding (open interest, options first)  |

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
([ADR 0012](0012-passwords-off-on-free-plan.md)); Workers Paid let them back on on 2026-12-09, with a
password setting ([ADR 0024](0024-passwords-back-on.md)). On 2026-12-11 signed-in people started
skipping the landing and sign-in pages, decided on the server without middleware
([ADR 0025](0025-session-redirects.md)), and Intelligence's overview layout was kept per browser
until an API store for per-account preferences exists ([ADR 0027](0027-intelligence-layout.md)). Also on 2026-11-29 came Skullet for loading states
([ADR 0013](0013-skullet-loading.md)), changing usernames ([ADR 0014](0014-account-settings.md)) and
market logos ([ADR 0015](0015-market-logos.md)). News ingestion, starting with investingLive's
feed, was decided on 2026-12-07 ([ADR 0019](0019-news-ingestion.md)), and positioning, seasonality, the calendar and
an outlook per market on 2026-12-08 ([ADR 0020](0020-market-context-sources.md)). On 2026-12-09 the
owner decided not to credit positioning's source, to show the ECB's and BoJ's meeting dates read
from their sites without credit, to show a lean per market with its weighted factors until trading
or risk controls arrive, and to add funding history (ADR 0020, phase three). Queues, KV and Python remain candidates. No job
queue, vendor SDK or infrastructure resource is created speculatively. Add a numbered ADR when
a concrete workflow resolves a row.

On 2026-12-09 the owner moved the account to Workers Paid and set a spend limit so that Dexera stays
inside what it includes ([ADR 0022](0022-workers-paid.md)). On the same day the owner had alerts
evaluated by a per-minute job instead of each tab's stream ([ADR 0023](0023-alerts-every-minute.md)),
which settles the always-on runtime for alerts; automation and strategies keep that row open. The
owner also kept stored market history at `lean` and left Durable Objects (exact rate limits across
isolates, ADR 0016's proposal 2, and a Hyperliquid relay) for when production shows limit gaps or
`hyperliquid_rejected`.

On 2026-12-12 models through OpenRouter got their architecture ([ADR 0029](0029-ai-through-openrouter.md)):
Perplexity Decider, free, is the decision model (JEV was an idea, not a choice), Gemma then Muse
Ember rewrite where a licence allows, Nemotron is planned for analysis and the Decider for tags.
The owner accepts that free endpoints may collect public and licensed prompts. Models stay off in
production until the owner turns them on.
