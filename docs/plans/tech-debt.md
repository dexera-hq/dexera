# Technical debt and missing evidence

Owner: Dexera maintainers | Reviewed: 2026-11-27

| Item                          | Owner         | Trigger / next action                                                    |
| ----------------------------- | ------------- | ------------------------------------------------------------------------ |
| Remote checks and governance  | Maintainers   | Push/review foundation, inspect CI, configure required checks            |
| Released API compatibility    | Backend owner | Add breaking-change checks before publishing a stable contract           |
| Dependency and license policy | Maintainers   | Select repository scanners and allowed licenses before distribution      |
| Product quality evidence      | Feature owner | Add domain-specific fixtures and full browser paths with first feature   |
| Always-on automation runtime  | Maintainers   | Choose a durable runtime with the first automated strategy               |
| First production deployment   | Maintainers   | Add the four repository secrets, merge, confirm the post-deploy check    |
| Waitlist storage              | Product owner | The landing form stores nothing; add D1 storage and consent copy         |
| Passkeys and single sign-on   | Backend owner | Hidden in the login block; implement WebAuthn and OAuth, then show them  |
| Legal pages                   | Product owner | Add terms and privacy pages, then pass their links to the login block    |
| Edge rate limiting            | Maintainers   | Add Cloudflare WAF limits on `/api/auth/*` if D1 limits see abuse        |
| Targeted sign-in lockout      | Backend owner | Others can spend an address's hourly limits; add per-client caps if seen |
| Email deliverability evidence | Maintainers   | Send a production code; check SPF/DKIM alignment and inbox placement     |
| Terminal in production        | Product owner | Market routes answer 503 until a `MarketData` provider is chosen         |
| Assistant and market limits   | Backend owner | No per-account rate limit or entitlement yet; add before a real model    |
| Chart history beyond memory   | Feature owner | Paged history stays in memory; cap or window it for very long sessions   |
| TypeScript 7                  | Maintainers   | Held on 5.9; upgrade when openapi-typescript supports TS 7's API         |

Open product choices belong in [open decisions](../decisions/open.md). These entries describe
missing evidence; they do not imply that a defect was observed in an implemented feature.
