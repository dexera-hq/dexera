# An own Hyperliquid relay, connected through Cloudflare

Owner: Backend owner | Reviewed: 2026-12-12

Status: planned, nothing built. Waits for the owner's decision in
[ADR 0026](../../decisions/0026-hyperliquid-egress.md) (proposed), where the owner leans toward this
relay, and for the trigger below. A Durable Object holding one shared socket stays a separate
decision.

## Objective

Dexera's Hyperliquid reads (catalog, mid prices, candles, funding, wallets, live streams) should
succeed whenever Hyperliquid itself is up, whoever else shares Cloudflare's egress IPs, by leaving
from one IPv4 address only Dexera uses. Scope: one relay host outside Cloudflare, its connection to
the API Worker through Cloudflare, and the adapter's transport (`apps/api/src/worker_entry/hyperliquid.rs`)
learning to use it with a direct fallback. Not in scope: other venues, `MARKET_HISTORY=full`, and
changes to how much Dexera reads.

## When to build it

Build when the owner decides, or sooner when one of these holds over a week of production logs:

- `hyperliquid_rejected` or failed syncs (`market_sync_candles_failed`, `market_sync_catalog_failed`)
  rise past the 2026-12-04 to 2026-12-11 baseline below;
- refusals reach what people see: tickers, charts or live streams that fail to open, or alerts that
  go blind (`alert_job_blind`);
- Dexera starts depending on Hyperliquid for anything with real funds at stake.

## Context

- **Production, measured** ([stream reads](../completed/stream-reads.md), PR #250, and Workers Logs
  read on 2026-12-12). 15 `hyperliquid_rejected` lines on 2026-12-04, then 50, 41, 70, 43, 55 and
  78, and 84 in the 24 hours to 2026-12-12, every one an HTTP 429, with failed syncs (37
  `market_sync_candles_failed` and 28 `market_sync_catalog_failed` in those 24 hours) and a few
  `hyperliquid_timeout`. Workers Logs may sample, so these counts are a floor.
- **Hyperliquid's limits** ([rate limits][hl-limits], read 2026-12-11). REST requests share "an
  aggregated weight limit of 1200 per minute" an IP. `allMids` weighs 2, the other info requests
  Dexera uses 20, `candleSnapshot` adds weight per 60 candles returned and `fundingHistory` per 20
  rows. WebSockets, per IP: 10 connections, 30 new connections a minute, 1,000 subscriptions, 2,000
  messages sent a minute.
- **Cloudflare's egress** (read 2026-12-11). Cloudflare publishes its egress space as shared
  ([IP addresses][cf-ips]). Dedicated egress IPs are Enterprise add-ons
  ([Gateway][cf-gateway], [dedicated CDN egress][cf-smart-shield]) and neither applies to a Worker's
  `fetch` on Workers Paid. A Durable Object has a location, not an address
  ([data location][cf-do-location]).
- **Cloudflare's connectors** (read 2026-12-12).
  - [Cloudflare Tunnel][cf-tunnel]: `cloudflared` "creates outbound-only connections to
    Cloudflare's global network", so the host has "No open inbound ports". "Available on all
    plans"; the page states no price. WebSockets through a tunnel are not stated on the pages read.
  - [Workers VPC][cf-vpc]: a Worker binding to services behind a tunnel ("Connect a Cloudflare
    Tunnel to your infrastructure, register each target as a VPC Service"). "Workers VPC is
    currently in beta", "Available on Free and Paid plans", and free on every Workers plan during
    the beta. One host and port per [VPC service][cf-vpc-services].
  - [Access service tokens][cf-service-tokens]: a client sends `CF-Access-Client-Id` and
    `CF-Access-Client-Secret`, the policy action is Service Auth, and the duration is set when the
    token is made (a year by default in the CLI, or `forever`). Whether a Worker's `fetch` passes
    Access with them is not stated; [`fetch`][cf-fetch] warns that "Requests to proxied hostnames in
    the same zone can be subject to Cloudflare rules or loop back to the same Worker".
  - Which address a third party sees on the path Worker, tunnel, VM, Hyperliquid is not stated on
    any page read. The VM makes the request, so it should be the VM's; the first deployment
    measures it.
- **Budgets.** [The budgets](../../engineering/deployment.md#plan-and-budgets) and
  [ADR 0022](../../decisions/0022-workers-paid.md): no overage. The relay changes where Dexera's
  subrequests go, not how many.

### Dexera's own weight a minute (from the code)

| Caller                                       | When                     | Weight, worst          | Note                                                 |
| -------------------------------------------- | ------------------------ | ---------------------- | ---------------------------------------------------- |
| Ingester (`SYNC_BUDGET`)                     | 46 minutes an hour       | 150                    | 40 of it is the catalog, every fifth minute          |
| Alert job (`MAX_RANGE_READS`)                | every minute             | 442                    | catalog 40, mids 2, up to 20 one-minute candle reads |
| Funding (`REQUESTS_PER_RUN`)                 | 6 minutes an hour        | about 110              | two `fundingHistory` pages of 500 and one candle     |
| Statistics                                   | 4 minutes an hour        | about 100              | 1,500 daily and 2,000 hourly candles                 |
| People's reads (tickers, charts, watchlists) | as used                  | 40 a minute an isolate | plus 2 a second for mids and a candle read per range |
| Live streams                                 | one socket per open view | no REST weight         | 10 sockets an IP, shared with other tenants          |

A busy alert minute plus the ingester is about 600, half the limit, and a typical minute about 210.
On its own IP Dexera would rarely come near 1,200, which is why one address of its own is enough.

### Volume

Info requests a day, from Workers Logs for the 24 hours to 2026-12-12 (read-only) and from the
code where no line is logged per request. The relay is sized by weight a minute, above; this is
what a provider counting requests would bill.

| Caller and request types                                        | A day           | Source                                                           |
| --------------------------------------------------------------- | --------------- | ---------------------------------------------------------------- |
| Ingester copies (`candleSnapshot`)                              | 2,654           | 2,617 copies in `market_synced`, 37 `market_sync_candles_failed` |
| Ingester catalog (`metaAndAssetCtxs`, `spotMetaAndAssetCtxs`)   | about 576       | two requests every fifth minute                                  |
| Funding (`fundingHistory`, `candleSnapshot`)                    | at most 402     | 134 `funding_ingested`, three requests a run                     |
| Statistics (`candleSnapshot`)                                   | 190             | 95 `stats_computed`, two requests a run                          |
| Alert job (`allMids`, both statistics, 1m `candleSnapshot`)     | 0               | no alert armed: 1,434 runs read nothing                          |
| People (tickers, charts, streams, watchlists)                   | about 700       | 78 market streams, 44 candle reads, 8 watchlist streams          |
| Wallets (`clearinghouseState`, `portfolio`, `userFillsByTime`…) | at most 720     | 144 `wallet_history` runs, estimated at five requests each       |
| **Total**                                                       | **about 5,240** | about 157,000 in a 30-day month                                  |

With alerts armed on 20 or more markets, the alert job adds up to 23 requests a minute, 33,120 a
day, for about 1.1 million a month at its cap.

## Options

| Option                                      | Fixes the shared IP                 | Cost                                               | Risk and complexity                                                               |
| ------------------------------------------- | ----------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------- |
| B2. Own relay, connected through Cloudflare | Yes, Dexera's IP                    | A small VM, about $4 to $6 a month, off Cloudflare | A host to patch. No open port. Concentrates all weight and sockets on one IP      |
| B1. Keyed provider                          | Only if it serves the request types | Free tiers exist                                   | Chainstack serves none of the market reads; QuickNode's figures unread (ADR 0026) |
| C. Durable Object gateway and cache         | No                                  | Inside included                                    | Same shared egress, a new runtime under a $0.01 spend limit                       |
| E. Cloudflare dedicated egress              | Yes                                 | Enterprise                                         | Not on Workers Paid, not documented for Worker subrequests                        |
| F. Own non-validating Hyperliquid node      | Yes                                 | A large machine                                    | Far more to run than Dexera's read volume justifies                               |

## Recommendation

B2: one relay on a VM with a dedicated IPv4, reached only through Cloudflare. It is the one option
that removes the cause for every request type and for the socket limit, for a few dollars a month,
and Cloudflare's connectors remove the public port that made it riskier than a provider.

## Design

### Relay (`apps/hyperliquid-relay`, Rust)

- Forwards `POST /info` to `https://api.hyperliquid.xyz/info` and the WebSocket path to
  `wss://api.hyperliquid.xyz/ws`, and nothing else: any other method or path is 404.
- Caps a request body (a few kilobytes: info requests are small) and a reply (the largest
  `candleSnapshot`, about 1 MB), with a timeout under the Worker's.
- Its own token bucket at 1,000 weight a minute, using the same weights as the adapter, answers 429
  with `Retry-After` before Hyperliquid would, so the Worker's fallback takes the excess. Holds at
  most 8 upstream sockets, leaving room under Hyperliquid's 10.
- Listens on localhost only; `cloudflared` is its sole client. Logs counts and status classes, never
  bodies, addresses or wallet addresses.

### Host

- A small VM (1 vCPU, 512 MB to 1 GB) with a dedicated IPv4 at a provider the owner picks, in a
  region near Hyperliquid's API. Inbound firewall closed except the provider's console; SSH by key
  only, or through the tunnel.
- Unattended security updates, the relay and `cloudflared` as system services that restart on
  failure, and a documented manual deploy until it earns automation.

### Connection to the Worker

Chosen when built, after a preview test of each:

1. **Workers VPC service binding** (preferred): the tunnel registers the relay as a VPC service and
   the API Worker gets a binding to it. No public hostname, no service token. Its blockers: it is in
   beta, and WebSockets through it must be tested.
2. **Hostname behind Access**: the tunnel publishes a hostname such as `hl-relay.<zone>` that no
   Worker route matches, with an Access application whose only policy is Service Auth for one
   service token. The Worker sends the token as two secrets. Test first that a Worker's `fetch`
   passes Access, and that the hostname does not loop back through the API Worker's routes.

### Worker transport

- `HYPERLIQUID_INFO_URL` and `HYPERLIQUID_WS_URL` (unset means Hyperliquid directly), or the VPC
  binding, and on the Access path `HYPERLIQUID_ACCESS_CLIENT_ID` and
  `HYPERLIQUID_ACCESS_CLIENT_SECRET` as Worker secrets.
- A failure, timeout or 429 from the relay falls back to Hyperliquid directly for that request, and
  the log says which path served it (`via`).
- Replies stay untrusted and pass the same validation. The relay never sees a secret beyond its
  tunnel credential, and no signing material exists on this path: info reads are public data.

## Acceptance criteria

- Over seven production days after the switch, no sampled `hyperliquid_rejected` comes from the
  relay (`via` = relay), and failed syncs fall to Hyperliquid's own outages.
- Hyperliquid sees the VM's address: measured once from the relay (an echo of its public IP before
  it is locked to Hyperliquid's host, or the relay's own outbound address) and recorded here.
- Stopping the relay sends every request direct within one request, with no error to people beyond
  what direct reads already give.
- Nothing but Cloudflare can reach the relay: a scan of the VM's address shows no open port.

## Steps

1. **Owner's decision** in ADR 0026, the VM provider and region, and the hostname or VPC path.
2. **Relay.** `apps/hyperliquid-relay` with tests for the allow list, body caps and the token
   bucket. CI builds it; no deploy automation yet.
3. **Host and tunnel.** Provision the VM, install the relay and `cloudflared`, create the tunnel,
   and the VPC service or the Access application and service token.
4. **Preview test.** From a preview Worker: an info read, a WebSocket subscription, the measured
   source address, the fallback with the relay stopped.
5. **Transport.** The variables or binding, the fallback and `via` in the adapter, mocked tests of
   the fallback. `pnpm contracts:generate` if any contract changes.
6. **Switch.** Set the variables in production, watch seven days, record the figures here.
7. **Docs.** ADR 0026 accepted, ADR 0011's consequences, the tech debt row,
   [deployment](../../engineering/deployment.md) (the VM's cost outside Cloudflare and the manual
   deploy) and [security](../../engineering/security.md) (a new host, the tunnel credential and any
   service token, and their rotation).

Budget: Cloudflare usage unchanged, the same subrequests to another host. No new writer, job, stream
or D1 row. Outside Cloudflare: the VM, which the owner approves.

## Measuring in production

With a read-only token (Workers Logs and GraphQL Analytics), per UTC day for seven days before and
after the switch: `hyperliquid_rejected` by `via`, `hyperliquid_timeout`, failed syncs, socket
failures, and the API Worker's CPU and requests against the budgets. The baseline is 2026-12-04 to
2026-12-11 above.

## Rollback

Unset `HYPERLIQUID_INFO_URL` and `HYPERLIQUID_WS_URL` (or remove the binding) in a deploy, or let
the fallback carry traffic while the relay is down; then delete the secrets, the tunnel, the Access
application and the VM.

## Decisions and reasons

- The address Hyperliquid limits must be outside Cloudflare's egress: Cloudflare documents no
  dedicated outbound IP for Workers on Workers Paid.
- A relay over a provider: Chainstack does not serve the request types Hyperliquid refuses, and a
  relay covers every type and the socket limit (ADR 0026).
- Through Cloudflare, not a public port: the tunnel closes the VM to the internet.
- Building it, the VM and its provider are the owner's decisions (ADR 0026).

## Validation

- 2026-12-11: `node scripts/check-docs.mjs` and `prettier --check` on the changed docs. No code
  changed.
- 2026-12-12: Chainstack's, QuickNode's and Cloudflare's pages read (links here and in ADR 0026);
  production's request counts read with a read-only token, nothing stored. `node
scripts/check-docs.mjs` and `prettier --check` on the changed docs. No code changed.

## Remaining risks

- The 429 cause is inferred: no Cloudflare page states how Worker subrequests pick an egress IP,
  and Hyperliquid does not document its response to a passed limit.
- Workers VPC is in beta and may change; WebSockets through a tunnel and a Worker passing Access are
  unverified until the preview test.
- One VM is one point of failure, softened by the direct fallback, and a host Dexera must keep
  patched.
- All of Dexera's weight and sockets on one IP: a burst of people's streams could reach Hyperliquid's
  10 sockets an IP sooner; the relay's own cap answers first and the fallback takes the rest.

[hl-limits]: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits
[cf-fetch]: https://developers.cloudflare.com/workers/runtime-apis/fetch/
[cf-ips]: https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/
[cf-gateway]: https://developers.cloudflare.com/cloudflare-one/traffic-controls/egress-policies/dedicated-egress-ips/
[cf-smart-shield]: https://developers.cloudflare.com/smart-shield/configuration/dedicated-egress-ips/
[cf-do-location]: https://developers.cloudflare.com/durable-objects/reference/data-location/
[cf-tunnel]: https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/
[cf-vpc]: https://developers.cloudflare.com/workers-vpc/
[cf-vpc-services]: https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/
[cf-service-tokens]: https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/
