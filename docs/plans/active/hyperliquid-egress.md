# Hyperliquid traffic that is reliable and bounded

Owner: Backend owner | Reviewed: 2026-12-11

Status: planned, nothing built. Stage 1 needs no new decision. Stage 2 waits for the owner's
choice in [ADR 0026](../../decisions/0026-hyperliquid-egress.md) (proposed). Stage 3 waits for a
measurement and a decision of its own.

## Objective

Dexera's Hyperliquid reads (catalog, mid prices, candles, funding, live streams) should succeed
when Hyperliquid itself is up, whoever else shares Cloudflare's egress IPs, and Dexera's own weight
should have a known ceiling. Scope: the adapter's transport (`apps/api/src/worker_entry/hyperliquid.rs`),
its caches (`apps/api/src/market/hyperliquid.rs`), the ingester (`market/hyperliquid/sync.rs`), the
alert job (`alerts/job.rs`), funding and statistics (`intelligence/funding`, `intelligence/stats`),
and, in stage 2, one egress endpoint outside Cloudflare. It does not cover other venues or
`MARKET_HISTORY=full`.

## Context

- **Production, measured** ([stream reads](../completed/stream-reads.md), PR #250). Workers Logs
  keep about one invocation in ten. They held 15 `hyperliquid_rejected` lines on 2026-12-04, then
  50, 41, 70, 43 and 55, and 78 on 2026-12-10, every one an HTTP 429, with failed syncs
  (`market_sync_candles_failed`, `market_sync_catalog_failed`) and a few `hyperliquid_timeout`.
  2026-12-10 is the first full day with the funding job (#233) also reading Hyperliquid.
- **Hyperliquid's limits** ([rate limits][hl-limits], read 2026-12-11). REST requests share "an
  aggregated weight limit of 1200 per minute" an IP. `allMids` weighs 2, the other info requests
  Dexera uses 20, `candleSnapshot` adds weight per 60 candles returned and `fundingHistory` per 20
  rows. Address-based limits apply to actions, not info requests. WebSockets, per IP: 10
  connections, 30 new connections a minute, 1,000 subscriptions, 2,000 messages sent a minute.
  The page does not say what happens when a limit is passed (Dexera sees 429) or whether
  subscriptions spend REST weight.
- **Cloudflare's egress** (read 2026-12-11). The Workers [`fetch` docs][cf-fetch] say nothing about
  the source IP of a subrequest, and Cloudflare publishes its egress space as shared
  ([IP addresses][cf-ips]: "Cloudflare uses 172.64.0.0/13 ... as public egress IP space").
  Dedicated egress IPs exist only as Enterprise add-ons: [Gateway dedicated egress IPs][cf-gateway]
  ("Only available as an add-on to Zero Trust Enterprise plans") and
  [dedicated CDN egress IPs][cf-smart-shield] (formerly Aegis, for traffic to a customer's own
  origin). Neither applies to a Worker's `fetch` to a third party on Workers Paid.
  [Smart Placement][cf-placement] moves where a Worker runs and gives no IP.
- **Durable Objects** are not used today. A $0.01 `usage_block` spend policy covers them on the
  account (PR #250), so any Durable Object usage past what Workers Paid includes blocks them.
  Nothing in their docs gives an object a dedicated or stable egress IP: an object stays where it
  was created ([data location][cf-do-location]), but that is a location, not an address. Workers
  Paid includes 1 million requests and 400,000 GB-s a month, each object billed at 128 MB
  ([pricing][cf-do-pricing]). An open outbound WebSocket keeps an object from hibernating
  ([lifecycle][cf-do-lifecycle]), so it is billed for duration the whole time.
- **Budgets.** [The budgets](../../engineering/deployment.md#plan-and-budgets) and
  [ADR 0022](../../decisions/0022-workers-paid.md): no overage. ADR 0011's "Budget" and
  consequences, ADR 0020's funding and statistics slots, and ADR 0023's alert job each state their
  share of the 1,200 weight. The tech debt row "Hyperliquid on shared IPs" and the "More market
  data venues" row of [open decisions](../../decisions/open.md) point here.

### Dexera's own weight a minute (from the code)

| Caller                                       | When                     | Weight, worst          | Note                                                 |
| -------------------------------------------- | ------------------------ | ---------------------- | ---------------------------------------------------- |
| Ingester (`SYNC_BUDGET`)                     | 46 minutes an hour       | 150                    | 40 of it is the catalog, every fifth minute          |
| Alert job (`MAX_RANGE_READS`)                | every minute             | 442                    | catalog 40, mids 2, up to 20 one-minute candle reads |
| Funding (`REQUESTS_PER_RUN`)                 | 6 minutes an hour        | about 110              | two `fundingHistory` pages of 500 and one candle     |
| Statistics                                   | 4 minutes an hour        | about 100              | 1,500 daily and 2,000 hourly candles                 |
| People's reads (tickers, charts, watchlists) | as used                  | 40 a minute an isolate | plus 2 a second for mids and a candle read per range |
| Live streams                                 | one socket per open view | no REST weight         | 10 sockets an IP, shared with other tenants          |

A busy alert minute plus the ingester is about 600, half the limit. With one alert armed a typical
minute is about 210. So Dexera alone rarely passes 1,200: the 429s come mostly from other tenants
on the same egress IPs, and cutting Dexera's weight lowers the odds without removing the cause.
Each isolate caches separately, and scheduled invocations often start cold, so the catalog is read
by the ingester and the alert job in the same minute.

## Options

| Option                                         | Fixes the shared IP | Cost                                                                                 | Risk and complexity                                                                         |
| ---------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| A. Cut weight, retry with jitter, serve stale  | No, lowers odds     | None                                                                                 | Low. In the Worker, testable with the recorded transport                                    |
| B1. Keyed Hyperliquid endpoint (a provider)    | Yes, limits per key | Free tiers exist; terms to check                                                     | A vendor and a secret between Dexera and Hyperliquid. No host to run                        |
| B2. Own relay with a dedicated IPv4            | Yes, Dexera's IP    | A small VM, about $4 to $6 a month, off Cloudflare                                   | A host to patch and watch. Must not become an open proxy. Concentrates all weight on one IP |
| C. Durable Object gateway and cache (REST)     | No                  | DO requests and duration, inside included                                            | Same shared egress. Adds a hop and a new runtime under a $0.01 spend limit                  |
| D. Durable Object holding Hyperliquid's socket | Partly (streams)    | Up to 324,000 GB-s a month if always open (81% included); message billing unmeasured | Removes one-socket-per-view. Does not help REST. Complex fan-out to SSE                     |
| E. Cloudflare dedicated egress                 | Yes                 | Enterprise                                                                           | Not available on Workers Paid, and not documented for Worker subrequests                    |
| F. Own non-validating Hyperliquid node         | Yes                 | A large machine                                                                      | Far more to run than Dexera's read volume justifies                                         |

[Keyed providers][qn-info] (QuickNode, [Chainstack][cs-candles] and others) serve the same `/info`
requests, priced per request or per plan rather than per shared IP. Which one, its free tier's
ceiling, and whether its terms allow displaying the data inside Dexera are checked in stage 2.

## Recommendation

1. **Now: option A** (stage 1). It is free, stays in the Worker, makes failures cheaper and
   visible, and is needed whatever comes next: a relay or provider also has a limit, and retries,
   stale-on-error and a ceiling protect against it too.
2. **Then: one egress endpoint whose limit Dexera owns** (stage 2, option B1 or B2, the owner's
   choice in ADR 0026). This is the only option that removes the cause on Workers Paid. Both share
   one transport change: a configurable info URL and optional credential, with a direct fallback.
   B1 is preferred if a provider's free tier and terms fit, since there is no host to run; B2
   otherwise.
3. **Not a Durable Object for 429s** (option C): nothing documented changes its egress IP, so it
   adds a runtime and a spend risk without fixing the cause. A Durable Object stays the candidate
   for one shared Hyperliquid socket (option D, stage 3) if stage 1's logs show streams refused for
   the 10 sockets an IP.

## Acceptance criteria

- Stage 1: every Hyperliquid failure log names its caller and the request type. A 429 or timeout
  on a scheduled read is retried at most twice with jittered backoff inside the 8 s timeout, and
  each retry is logged. A failed read serves the last good catalog, mids and range for up to five
  minutes, marked late in the response. The ingester reads the catalog hourly. Over seven
  production days the sampled `market_sync_candles_failed` and `market_sync_catalog_failed` fall
  by at least half against 2026-12-04 to 2026-12-10, with no new D1 or CPU cost above the budgets.
- Stage 2 (if decided): Dexera's reads go through the chosen endpoint, a Worker-side ceiling keeps
  them under its limit, and over seven production days no sampled `hyperliquid_rejected` comes
  from it (`via` = endpoint). A failing endpoint falls back to direct within one request.
- Stage 3 (if decided): measured in its own plan.

## Steps

### Stage 1: weight, retries and visibility (no new decision)

1. **Attribute failures.** Pass a caller (`ingester`, `alerts`, `funding`, `statistics`, `request`,
   `stream`) and the request type to the transport, and add both to `hyperliquid_rejected`,
   `hyperliquid_timeout` and `hyperliquid_unreachable`. Log a refused or failed subscription as
   `hyperliquid_socket_failed` with its close code, so the WebSocket limit is visible.
2. **Retry with full jitter.** On 429, a timeout or a network error, a scheduled caller retries at
   most twice, sleeping a random 250 to 1,500 ms, within the existing 8 s timeout and the job's
   weight budget (each retry counts as its weight). Request-path reads retry once at most, then
   serve stale. Log `hyperliquid_retried` with the outcome. No retry on other 4xx or a malformed
   reply.
3. **Serve stale on failure.** Keep the last good snapshot, mids and day range in the isolate's
   cache past their TTL, and use them for up to five minutes when a refresh fails. Responses and
   stream events that carry them say so (a `stale` flag in the contract), and the terminal marks
   them with a late badge rather than an error (frontend guide, Copy). `pnpm contracts:generate`.
4. **Catalog hourly in the ingester.** `CATALOG_EVERY_MINUTES` from 5 to 60. The listing rules
   already have a week of hysteresis, and perpetual delistings are rare; a delisting is then
   noticed within the hour, so ADR 0011's delisting notices say "within an hour". Saves about 440
   weight an hour.
5. **Lighter alert job.** Read `allMids` (2) alone when no armed alert needs the day's open,
   volume or context, and read the catalog only for those that do. Skip a candle range read for a
   market whose alerts cannot trigger at the current price distance.
6. **One weight ledger in the code.** A `market::hyperliquid::weight` module states each request's
   weight (base plus per-item) and each caller's ceiling, replacing the scattered constants
   (`CATALOG_WEIGHT`, `CANDLE_WEIGHT`, the alert and funding comments), with a test that the
   scheduled callers' worst minute stays under 600.
7. **Docs.** Amend ADR 0011's Budget, ADR 0023's figures, and this plan's evidence.

Budget: no new writer, job or stream. Retries add at most two subrequests per failed read; at the
measured rate (about 800 failures a day scaled up) that is under 2,000 subrequests and a few
seconds of CPU a day, well under 0.1% of the CPU budget. Stale values live in isolate memory: no D1
row.

### Stage 2: an egress endpoint Dexera owns (after ADR 0026)

1. **Transport.** `HYPERLIQUID_INFO_URL` and `HYPERLIQUID_WS_URL` (plain variables, defaulting to
   Hyperliquid's) and an optional `HYPERLIQUID_CREDENTIAL` Worker secret sent as the endpoint
   requires. Replies stay untrusted and pass the same validation. A failure or 429 from the
   endpoint falls back to Hyperliquid directly for that request and logs `via`.
2. **Ceiling.** The chosen endpoint's limit becomes a constant, and the Worker spends at most 80%
   of it across scheduled callers by their stated worst case. Request-path reads go through the
   endpoint only while a per-isolate share remains, else direct, so people's traffic can never
   starve the jobs.
3. **B1, provider.** Pick the provider whose free tier covers Dexera's volume (about 150,000
   requests a month, 1.1 million with the alert job at its cap; see "Provider evaluation" below),
   serves `metaAndAssetCtxs`, `spotMetaAndAssetCtxs`, `allMids`, `candleSnapshot` and
   `fundingHistory` from its own node, and whose terms allow showing the data in Dexera. Record it
   in ADR 0026 and in [security](../../engineering/security.md) as a new outbound host. Chainstack
   was checked on 2026-12-12 and serves none of those five.
4. **B2, relay.** A minimal forwarder on a VM with a dedicated IPv4, at a provider the owner picks:
   only `POST /info` and the WebSocket path to `api.hyperliquid.xyz`, a bearer token from the
   Worker secret, a body size cap, no request logging beyond counts, HTTPS only, unattended
   security updates. Its own token bucket at 1,000 weight a minute, by request type, answers 429
   before Hyperliquid would. Source in the repository (`apps/hyperliquid-relay`, Rust), deployed
   by a documented manual step until it earns automation.
5. **Docs.** ADR 0011's consequences, the tech debt row, `deployment.md` (the endpoint's cost
   outside Cloudflare), `security.md`.

Budget: Cloudflare cost unchanged (the same subrequests, now to another host). B1 costs nothing
inside a free tier. B2 costs the VM, outside Cloudflare's bill, which the owner approves.

#### Provider evaluation (2026-12-12)

Dexera's info requests a day, from production's Workers Logs for the 24 hours to 2026-12-12
(read-only, with `pnpm usage` and the same telemetry queries), and from the code where no line is
logged per request:

| Caller and request types                                        | A day now       | After stage 1   | Source                                                           |
| --------------------------------------------------------------- | --------------- | --------------- | ---------------------------------------------------------------- |
| Ingester copies (`candleSnapshot`)                              | 2,654           | 2,654           | 2,617 copies in `market_synced`, 37 `market_sync_candles_failed` |
| Ingester catalog (`metaAndAssetCtxs`, `spotMetaAndAssetCtxs`)   | about 576       | 48              | every fifth minute, then hourly                                  |
| Funding (`fundingHistory`, `candleSnapshot`)                    | at most 402     | at most 402     | 134 `funding_ingested`, three requests a run                     |
| Statistics (`candleSnapshot`)                                   | 190             | 190             | 95 `stats_computed`, two requests a run                          |
| Alert job (`allMids`, both statistics, 1m `candleSnapshot`)     | 0               | 0               | no alert armed: 1,434 runs read nothing                          |
| People (tickers, charts, streams, watchlists)                   | about 700       | about 700       | 78 market streams, 44 candle reads, 8 watchlist streams          |
| Wallets (`clearinghouseState`, `portfolio`, `userFillsByTime`…) | at most 720     | at most 720     | 144 `wallet_history` runs, estimated at five requests each       |
| Retries                                                         | 0               | at most 168     | two for each of 84 `hyperliquid_rejected`                        |
| **Total**                                                       | **about 5,240** | **about 4,880** | about 146,000 in a 30-day month                                  |

With alerts armed on 19 or more markets the alert job adds up to 22 requests a minute (mids, both
statistics, 19 ranges), 31,680 a day, for about 1.1 million a month at the cap.

| Allowance, read 2026-12-12               | Monthly                   | Dexera after stage 1                          | Margin                     | Serves Dexera's market reads                    |
| ---------------------------------------- | ------------------------- | --------------------------------------------- | -------------------------- | ----------------------------------------------- |
| Chainstack Developer, free, 25 req/s     | 3,000,000 RU, 1 a request | 146,000 RU (5%); 1.1 million at the cap (37%) | about 20×; 2.7× at the cap | No: only `spotMeta` and the clearinghouse reads |
| Chainstack Growth, $49 a month           | 20,000,000 RU             | as above                                      | 137×; 18× at the cap       | No, same methods                                |
| QuickNode, 20 credits an `/info` request | not readable (404)        | 2.9 million credits; 22 million at the cap    | unknown                    | Yes, all five listed                            |

Conclusion for ADR 0026: Chainstack's allowance would be ample, but it cannot carry the requests
Hyperliquid refuses, so it does not remove the cause. B1 stays open only for a provider that serves
those requests from its own node (QuickNode lists them; its plan figures need reading); otherwise
B2 is the option that removes the cause for every request type and the socket.

### Stage 3: one shared socket (only if stage 1 shows refused streams)

If `hyperliquid_socket_failed` shows the 10 sockets an IP refusing views, plan a Durable Object
that holds one Hyperliquid WebSocket (up to 1,000 subscriptions) while any view is open, and fans
updates to the API's streams. Before deciding, measure in a preview how Cloudflare bills messages
received on an outbound socket, since the 20:1 ratio is documented for incoming messages to
accepted sockets. Bound it against the $0.01 Durable Objects spend limit: always open it would use
about 324,000 of the 400,000 GB-s included a month. With a stage 2 relay, the relay's own IP
already holds 10 sockets for Dexera alone, which may make this stage unnecessary.

## Measuring in production

With a read-only token (Workers Logs and GraphQL Analytics), per UTC day for seven days after each
stage: the sampled count of `hyperliquid_rejected` by `caller` and `via`, `hyperliquid_retried` by
outcome, `hyperliquid_socket_failed`, `market_sync_candles_failed` and
`market_sync_catalog_failed`, and the API Worker's CPU and requests against the budgets. The
baseline is 2026-12-04 to 2026-12-10 above. Record the figures here.

## Rollback

- Stage 1: revert the change; nothing is stored. The catalog interval is one constant.
- Stage 2: unset `HYPERLIQUID_INFO_URL` and `HYPERLIQUID_WS_URL` (a deploy) or let the fallback
  carry traffic while the endpoint is down; then delete the secret and stop the VM or close the
  provider account.
- Stage 3: its own plan.

## Decisions and reasons

- A Durable Object is not the 429 fix: Cloudflare documents no egress change for it, and Dexera's
  own weight is not what passes the limit.
- Retries before a relay: cheap, and needed against any endpoint's limit.
- Paying for a relay, adopting a provider and adopting Durable Objects are the owner's decisions
  (ADR 0026, stage 3).

## Validation

- 2026-12-11: `node scripts/check-docs.mjs` and `prettier --check` on the changed docs (this
  plan's PR). No code changed.
- 2026-12-12, provider evaluation: Chainstack's and QuickNode's pages read on 2026-12-12 (links in
  ADR 0026); production's request counts read with a read-only token, nothing stored.
  `node scripts/check-docs.mjs` and `prettier --check` on the changed docs.

## Remaining risks

- The 429 cause is inferred: no Cloudflare page states how Worker subrequests pick an egress IP,
  and Hyperliquid does not document its response to a passed limit. Stage 1's caller field tests
  the inference: 429s on minutes where Dexera's own weight is low confirm it.
- A provider adds a third party's terms and uptime; a relay adds a host Dexera must keep secure.
- Retries on a shared IP may land on the same exhausted IP; stage 1 measures how often they work.

[hl-limits]: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits
[cf-fetch]: https://developers.cloudflare.com/workers/runtime-apis/fetch/
[cf-ips]: https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/
[cf-gateway]: https://developers.cloudflare.com/cloudflare-one/traffic-controls/egress-policies/dedicated-egress-ips/
[cf-smart-shield]: https://developers.cloudflare.com/smart-shield/configuration/dedicated-egress-ips/
[cf-placement]: https://developers.cloudflare.com/workers/configuration/placement/
[cf-do-location]: https://developers.cloudflare.com/durable-objects/reference/data-location/
[cf-do-pricing]: https://developers.cloudflare.com/durable-objects/platform/pricing/
[cf-do-lifecycle]: https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/
[qn-info]: https://www.quicknode.com/docs/hyperliquid/info-endpoints/candleSnapshot
[cs-candles]: https://docs.chainstack.com/reference/hyperliquid-info-candle-snapshot
