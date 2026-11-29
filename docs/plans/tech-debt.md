# Technical debt and missing evidence

Owner: Dexera maintainers | Reviewed: 2026-11-29

| Item                          | Owner         | Trigger / next action                                                    |
| ----------------------------- | ------------- | ------------------------------------------------------------------------ |
| Remote checks and governance  | Maintainers   | Push/review foundation, inspect CI, configure required checks            |
| Released API compatibility    | Backend owner | Add breaking-change checks before publishing a stable contract           |
| Dependency and license policy | Maintainers   | Select repository scanners and allowed licenses before distribution      |
| Product quality evidence      | Feature owner | Add domain-specific fixtures and full browser paths with first feature   |
| Always-on automation runtime  | Maintainers   | Choose a durable runtime with the first automated strategy               |
| Production auth and storage   | Maintainers   | Deploy is live; sign in on usedexera.com, then upload a profile picture  |
| Waitlist storage              | Product owner | The landing form stores nothing; add D1 storage and consent copy         |
| Passkeys and single sign-on   | Backend owner | Hidden in the login block; implement WebAuthn and OAuth, then show them  |
| Legal pages                   | Product owner | Add terms and privacy pages, then pass their links to the login block    |
| Edge rate limiting            | Maintainers   | Add Cloudflare WAF limits on `/api/auth/*` if D1 limits see abuse        |
| Targeted sign-in lockout      | Backend owner | Others can spend an address's hourly limits; add per-client caps if seen |
| Email DMARC reports           | Maintainers   | DMARC is `p=quarantine` with no reports; enable reports, then `p=reject` |
| Hyperliquid on shared IPs     | Backend owner | 429s stall tickers and live data; history is stored. Then a DO or relay  |
| Demo price reads per isolate  | Feature owner | Each cold isolate reads ~450 weight of hourly candles for the demos once |
| Assistant and market limits   | Backend owner | No per-account rate limit or entitlement yet; add before a real model    |
| Chart history beyond memory   | Feature owner | Paged history stays in memory; cap or window it for very long sessions   |
| D1 free plan writes           | Backend owner | Free plan kept; catalog, alert notice and cleanup writes have no budget  |
| Short-interval stored history | Backend owner | `lean` keeps no 1m/5m/15m; on Workers Paid: migration, `full`, backfill  |
| Passwords while off           | Backend owner | Off (ADR 0012); before turning on, let accounts without one set it       |
| Code sign in CPU, cold        | Backend owner | About 16 ms locally, 10 ms allowed; check production CPU time            |
| Transitive npm alerts         | Maintainers   | Dependabot opened no pull request for these; refresh lockfile by hand    |
| Rust advisories               | Maintainers   | `cargo deny check advisories` finds more than Dependabot; run it by hand |
| Unmaintained `chrono`         | Backend owner | Pulled in by `worker` (RUSTSEC-2026-0543); update when `worker` drops it |
| Vendored Skullet              | Maintainers   | Unreleased commit; when a release has `remember`, pin it, drop vendor/   |

Open product choices belong in [open decisions](../decisions/open.md). These entries describe
missing evidence; they do not imply that a defect was observed in an implemented feature.
