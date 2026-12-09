# Deployment

Owner: Dexera maintainers | Reviewed: 2026-12-09

Production runs on Cloudflare ([ADR 0003](../decisions/0003-cloudflare-hosting.md)). A push to
`main` runs CI; when CI passes, the Deploy workflow runs `node scripts/deploy.mjs`:

1. Find the D1 databases named in `apps/api/wrangler.jsonc` (`dexera`, and `dexera-market` for
   stored market data), creating each on the first run, and create the `dexera-pictures` R2
   bucket the same way.
2. Apply each database's migrations (`apps/api/migrations`, `apps/api/market-migrations`) with
   `wrangler d1 migrations apply --remote`.
3. Sync `AUTH_SECRET` and `RESEND_API_KEY` to the `dexera-api` Worker.
4. Deploy `dexera-api` (Rust/wasm, private, no public route).
5. Build with OpenNext and deploy `dexera-web` on `usedexera.com`.
6. Poll `/api/health` on the web Worker's custom domain until the API reports ready.

The script stops before changing anything if a required secret is missing or malformed. Only the
commit at the tip of `main` deploys: when CI for an older commit finishes after a newer push, that
run skips, so production never moves backwards. The workflow can also be started by hand from
the Actions tab (`workflow_dispatch`) to redeploy `main`; it refuses other branches.

## One-time setup

Add these repository secrets (Settings › Secrets and variables › Actions). The repository is
public, so they can move to a `production` environment with required reviewers; none exists yet.

| Secret                  | Value                                                                     |
| ----------------------- | ------------------------------------------------------------------------- |
| `CLOUDFLARE_ACCOUNT_ID` | The account that owns the `usedexera.com` zone                            |
| `CLOUDFLARE_API_TOKEN`  | A token with the permissions below                                        |
| `AUTH_SECRET`           | A new random value, for example `openssl rand -hex 32`                    |
| `RESEND_API_KEY`        | A Resend key with sending access, ideally limited to `send.usedexera.com` |

```sh
gh secret set CLOUDFLARE_ACCOUNT_ID
gh secret set CLOUDFLARE_API_TOKEN
openssl rand -hex 32 | gh secret set AUTH_SECRET
gh secret set RESEND_API_KEY
```

API token permissions: Account › Workers Scripts: Edit, Account › D1: Edit, Account › Workers
R2 Storage: Edit, Account › Account Settings: Read, and for the `usedexera.com` zone: Workers Routes: Edit, DNS: Edit and
Zone: Read.

The edge's rate limiting rule ([ADR 0016](../decisions/0016-rate-limits.md)) is applied by hand, once
and after it changes, with a separate short-lived token for the `usedexera.com` zone: Zone WAF: Edit
and Zone: Read.

```sh
CLOUDFLARE_API_TOKEN=... pnpm firewall        # says whether the zone has the rule
CLOUDFLARE_API_TOKEN=... pnpm firewall apply  # makes it so
```

`usedexera.com` is attached to the web Worker as a custom domain. If the apex already has a
DNS record pointing elsewhere, remove it first or the deploy reports a conflict. Email is sent
from `Dexera <auth@send.usedexera.com>`; change `EMAIL_FROM` in `apps/api/wrangler.jsonc`.

The Resend domain is `send.usedexera.com`, so its records live one level below it. In the
`usedexera.com` Cloudflare zone (DNS only, not proxied) they are:

| Type | Name                     | Value                                                |
| ---- | ------------------------ | ---------------------------------------------------- |
| TXT  | `resend._domainkey.send` | The DKIM key shown for the domain in Resend          |
| MX   | `send.send`              | `feedback-smtp.eu-west-1.amazonses.com`, priority 10 |
| TXT  | `send.send`              | `v=spf1 include:amazonses.com ~all`                  |

Records at `resend._domainkey` and `send` belong to a bare `usedexera.com` Resend domain and do
not verify this one. `_dmarc.usedexera.com` is `v=DMARC1; p=quarantine;` and covers
subdomains; set up SPF and DKIM for any new sender on the domain before it sends. Until Resend shows the domain as verified, every send fails with
`403 validation_error`, logged as `resend_rejected`, and code requests answer
`503 email_unavailable`.

The post-deploy check reads `/api/health`, which proves the API Worker is configured but does
not touch D1, R2 or Resend. After a change to mail, storage or secrets, request a code on
`/login` (or `POST /api/auth/code` with an `Origin: https://usedexera.com` header and Resend's
`delivered@resend.dev` test address): `202` means D1 stored the code and Resend accepted it,
and `503 email_unavailable` means D1 worked but Resend refused the message.

## Operating

- **Logs:** Workers observability is enabled for both Workers. API events are JSON with
  matched routes and event names; emails, codes, tokens and IPs are not logged.
- **Rollback:** `wrangler rollback` in `apps/web` or `apps/api` restores the previous version.
  Migrations are forward-only; write a new migration to undo one. D1 Time Travel can restore data.
- **Secrets:** rotating `AUTH_SECRET` invalidates outstanding codes, client and login digests
  and private room passwords, but not sessions or account passwords (Argon2id uses no pepper). To end every session, delete the rows in the `sessions` table.
- **Market ingester:** a cron every minute copies Hyperliquid's catalog and closed candles into
  `dexera-market` (`market_synced`, `market_catalog_synced`; failures `market_sync_*`). It
  copies forward only, within a row budget a run set by `MARKET_HISTORY` (`lean` for D1's free
  plan, `full` for Workers Paid; see ADR 0011). Production keeps `lean`.
- **News ingester:** a cron every five minutes reads investingLive's feed into `dexera-market`
  (`news_ingested` with counts, then `news_source_failed` and `news_feed_*`). At most 10 stories a run
  and 300 a day, 21 rows each at most (6,588 a day worst case, about 2,000 typical, see
  [ADR 0019](../decisions/0019-news-ingestion.md)). Unset `NEWS` to stop it.
- **Free plan:** the account stays on Cloudflare's free plan (decided 2026-11-28). D1's
  100,000 rows written a day are shared by `dexera` and `dexera-market`; past them, every
  write to either fails until 00:00 UTC, sign-in, sessions, alerts and notifications included.
  `apps/api/tests/write_budget.rs` keeps the ingester's worst case under half of it. Check the
  usage in each database's Metrics › Row Metrics in the D1 dashboard and add both databases
  together. Cloudflare's [usage notifications](https://developers.cloudflare.com/notifications/notification-available/)
  need a Professional plan or higher and a pay-as-you-go account, and the page does not list D1
  (read on 2026-11-30).
- **D1 use:** measured locally and estimated on 2026-11-29, not read from production: about 11,000
  rows written a day idle (11% of the limit), about 14% with five developers, before #190 made
  each stored copy write one more row (about 2,400 a day). Since #190, idle reads
  use about 2% of the 5 million rows a day (28% before), and one tab open all day with 20 alerts and
  a room under 5% more ([stream reads](../plans/active/stream-reads.md); local figures too). No write cap is needed. Revisit at 50,000 writes or 3.5
  million reads in a day, at about 10 daily users, before any public launch, after an ingester or
  cleanup outage of 3 days or more, or on 2027-02-15. The expiry backlog falls around 23 to 27
  February 2027.
- **Read from production on 2026-12-01** (Cloudflare's GraphQL Analytics; figures in
  [stream reads](../plans/active/stream-reads.md#production-reading-2026-12-01)): idle reads fell from
  about 62,000 rows an hour to about 3,700 after #190, in line with the 2% estimate, and daily writes
  stayed under 14%. Too few people used it to show what many tabs cost.
- **Read again on 2026-12-09** ([figures](../plans/active/stream-reads.md#production-reading-2026-12-09)):
  five idle days read 1.7 to 1.8% and wrote 14.4 to 15.0%, and Intelligence adds about 1.5% of
  writes. Requests stayed under 8% a day, mostly scanners on the web Worker.
- **CPU on the free plan:** 10 ms a request. Passwords are off because a hash exceeds it
  ([ADR 0012](../decisions/0012-passwords-off-on-free-plan.md)). A cold code sign in took about
  16 ms locally, so watch the API's CPU time and `exceededResources` outcomes (the status
  Cloudflare reports; Workers Logs name it, `exceededCpu`). 58 `dexera-api` invocations were cut on
  2026-11-29, 114 on 2026-12-01 and 33 on 2026-12-09, each time the alert stream after a tab kept it
  open back to back (110 to 270 ms a stream). Scheduled runs are not cut although most exceed 10 ms:
  the catalog minute and the statistics job use about 40 ms at P50, news 14 ms.
- **Wallet history:** migration 0009 enqueues linked wallets. A ten-minute cron claims one wallet
  and runs one sync step, sharing the interactive sync quota. An abandoned lease expires after two
  minutes. Check the remaining count with `SELECT COUNT(*) FROM wallet_history_backfills`.
  A provider failure leaves the job queued and logs `wallet_history_backfill_pending`.
- **Cleanup:** a daily cron (03:17 UTC) deletes codes and password attempts older than a day,
  expired sessions, old chat join attempts and every market's 1m, 5m and 15m candles older
  than 90 days, and stories older than 90 days. Picture objects whose delete failed are logged
  (`avatar_object_orphaned`) and never served; nothing removes them yet.
- **Pictures:** the R2 bucket is private; the API serves pictures only to signed-in people.

## Local equivalents

`pnpm dev` runs the same Workers' code paths locally with a local D1 and R2 and email codes written to
the log, which the runner shows in its terminal. To send real email locally, put `DEXERA_ENVIRONMENT`, `EMAIL_DELIVERY=resend`,
`EMAIL_FROM` and `RESEND_API_KEY` in the ignored `apps/api/.dev.vars`. `pnpm check:bundles`
builds both Worker bundles with `wrangler deploy --dry-run`, which needs no credentials; CI
runs it too.
