# Technical debt and missing evidence

Owner: Dexera maintainers | Reviewed: 2026-12-11

| Item                           | Owner         | Trigger / next action                                                    |
| ------------------------------ | ------------- | ------------------------------------------------------------------------ |
| Released API compatibility     | Backend owner | Add breaking-change checks before publishing a stable contract           |
| Dependency and license policy  | Maintainers   | Select repository scanners and allowed licenses before distribution      |
| Product quality evidence       | Feature owner | Add domain-specific fixtures and full browser paths with first feature   |
| Always-on automation runtime   | Maintainers   | Choose a durable runtime with the first automated strategy               |
| Production checks              | Maintainers   | Owner reported "Production works" 2026-11-30; itemize, with rows and CPU |
| Waitlist storage               | Product owner | The landing form stores nothing; add D1 storage and consent copy         |
| Passkeys and single sign-on    | Backend owner | The login card shows them as unavailable; implement WebAuthn and OAuth   |
| Legal pages                    | Product owner | Add terms and privacy pages, then pass their links to the login block    |
| Rate limits per location       | Maintainers   | The edge rule is on; decide ADR 0016 proposal 1 (Rate Limiting binding)  |
| Limits across isolates         | Maintainers   | Memory limits and streams are per isolate; decide ADR 0016 proposal 2    |
| Old replies after an edit      | Chat owner    | Only the 50 newest replies of an open room refresh; the rest on reload   |
| Edits of very old messages     | Chat owner    | The search for replies scans the room after it; index `reply_to` if seen |
| Reaction picker's exit         | Chat owner    | A click on Add reaction while the picker fades out only dismisses it     |
| Moderation beyond its rules    | Product owner | No appeals, emails or automatic moderation; decide before launch         |
| Local API stall in CI          | Maintainers   | One 18 s stall, cause unknown; read `machine.jsonl` when it recurs       |
| Assistant tooltip test         | Feature owner | Failed once, not reproduced; read its trace for a scroll when it recurs  |
| Targeted sign-in lockout       | Backend owner | Others can spend an address's hourly limits; add per-client caps if seen |
| Email DMARC reports            | Maintainers   | DMARC is `p=quarantine` with no reports; enable reports, then `p=reject` |
| Hyperliquid on shared IPs      | Backend owner | 429s stall tickers and live data; [plan](active/hyperliquid-egress.md)   |
| Demo price reads per isolate   | Feature owner | Each cold isolate reads ~450 weight of hourly candles for the demos once |
| Assistant entitlements         | Backend owner | Rate limited per account; add a budget per plan before a real model      |
| Chart history beyond memory    | Feature owner | Paged history stays in memory; cap or window it for very long sessions   |
| Writes outside the ledgers     | Backend owner | People's writes, `write_budget` upserts, local chat simulation; read D1  |
| Ledgers held per isolate       | Backend owner | If D1 fails both add and mark, only that isolate stops for the day       |
| Alert job CPU in production    | Backend owner | 17 ms local with one alert, 84 at 10,000 (ADR 0023); read after deploy   |
| Usage readings by hand         | Maintainers   | No script reads the cycle's use; read the dashboards each cycle (12th)   |
| Delisting notices scan alerts  | Backend owner | All alerts per recent delisting, every catalog run; index if alerts grow |
| Short-interval stored history  | Backend owner | `lean` keeps no 1m/5m/15m; next: migration, backfill, budget for `full`  |
| Password route CPU             | Backend owner | Measured locally only (ADR 0024); read their P99 after the deploy        |
| Scanner requests on the web    | Maintainers   | Edge rule blocks 79% (ADR 0016); widen it from 404s in Workers Logs      |
| Rust advisories                | Maintainers   | `cargo deny check advisories` finds more than Dependabot; run it by hand |
| Unmaintained `chrono`          | Backend owner | Pulled in by `worker` (RUSTSEC-2026-0543); update when `worker` drops it |
| Vendored Skullet               | Maintainers   | Unreleased commit; when a release has `remember`, pin it, drop vendor/   |
| Alerts past their ledger       | Backend owner | `dexera-alerts` at its budget stops alerts to 00:00 UTC; logged, no UI   |
| Drawings after sign out        | Feature owner | Kept in the browser's localStorage until an API store exists (ADR 0010)  |
| Intelligence layout per device | Feature owner | Kept in the browser's localStorage until an API store exists (ADR 0027)  |
| Chart three-finger pinch       | Feature owner | Lifting one pinching finger with a third down can jump the zoom once     |
| Browsers and assistive tech    | Feature owner | Skullet and settings ran in Chromium only; try Safari, Firefox, readers  |
| Username races on D1           | Backend owner | Simultaneous changes are tested on the memory store only                 |
| Venue logos, cold isolates     | Backend owner | Each reads Hyperliquid again, and every logo a D1 session; cache at edge |

Open product choices belong in [open decisions](../decisions/open.md). These entries describe
missing evidence; they do not imply that a defect was observed in an implemented feature.
