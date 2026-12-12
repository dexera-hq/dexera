# ADR 0026: Hyperliquid egress Dexera owns

Owner: Dexera maintainers | Reviewed: 2026-12-12

Status: proposed on 2026-12-11, revised on 2026-12-12. The owner leans toward an own relay
connected to Cloudflare (B2 below) and will decide when Hyperliquid's refusals start to matter;
nothing is built until then. A keyed provider (B1) was evaluated on 2026-12-12: Chainstack does not
serve the request types Dexera reads, and QuickNode's plan figures could not be read. Would amend
the consequences of [ADR 0011](0011-hyperliquid-market-data.md) and resolve the shared-IP part of
the "More market data venues" row of [open decisions](open.md). The work is planned in
[Hyperliquid egress](../plans/active/hyperliquid-egress.md).

## Context

Hyperliquid limits REST info requests to 1,200 weight a minute an IP and WebSockets to 10
connections an IP ([rate limits][hl-limits]). Workers reach it from Cloudflare's shared egress
space ([IP addresses][cf-ips]), so other tenants spend the same budget. Production has logged HTTP
429s (`hyperliquid_rejected`) every day since 2026-12-04, 15 to 84 a day, with failed candle and
catalog syncs. Dexera's own worst minute is about 600 weight and a typical one about 210, so its
own traffic is not what passes the limit.

Nothing on Cloudflare gives a Worker's `fetch` an IP of its own on Workers Paid. Dedicated egress
IPs are Enterprise add-ons, for Gateway traffic and for traffic to a customer's own origin
([Gateway][cf-gateway], [dedicated CDN egress][cf-smart-shield]). A Durable Object runs in one place
([data location][cf-do-location]), but nothing documented gives it its own IP. So the address
Hyperliquid limits has to be a host outside Cloudflare's egress; Cloudflare can still carry and
guard the connection to it.

## Proposed decision

Send Dexera's Hyperliquid reads through one endpoint whose limit is Dexera's own, configured by
`HYPERLIQUID_INFO_URL`, `HYPERLIQUID_WS_URL` and the credentials the endpoint needs, as Worker
secrets, with Hyperliquid directly as the fallback for any request the endpoint fails or refuses.
Replies stay untrusted and pass the adapter's validation. The owner picks one:

- **B2, an own relay connected through Cloudflare** (the owner's leaning). A minimal forwarder in
  the repository (Rust) on a small VM with a dedicated IPv4, at a provider the owner chooses, about
  $4 to $6 a month outside Cloudflare's bill. It forwards only `POST /info` and the WebSocket path
  to Hyperliquid, caps bodies, logs counts only and enforces 1,000 weight a minute itself.
  - The VM opens no inbound port: `cloudflared` on it holds an outbound-only [Cloudflare
    Tunnel][cf-tunnel] ("No open inbound ports"). The Worker reaches it one of two ways, chosen when
    built: a [Workers VPC][cf-vpc] service binding over that tunnel, with no public hostname at all
    (in beta, free on every Workers plan while it is), or a hostname whose [Access][cf-access] policy
    (Service Auth) admits only a [service token][cf-service-tokens] the Worker sends as
    `CF-Access-Client-Id` and `CF-Access-Client-Secret`.
  - Hyperliquid sees the VM's own address, since the VM makes the request (inferred: no Cloudflare
    page states it, and the plan measures it).
  - Adds a host to keep patched, and a tunnel credential (and, on the Access path, a service token)
    to rotate.
- **B1, a keyed provider.** A provider that serves Hyperliquid's `/info` requests from its own node
  with a per-key limit. No host to run. Only with a provider that serves every request type Dexera
  uses and whose terms allow showing the data in Dexera (evaluation below).

A Durable Object gateway is not adopted for this: it would add a runtime and a spend risk without a
documented change of IP.

## Provider evaluation (read 2026-12-12)

### Chainstack

Read on Chainstack's [pricing][cs-pricing], [request units][cs-ru], [quotas][cs-quotas],
[Hyperliquid methods][cs-methods], [method reference][cs-candles], [terms][cs-tos],
[statistics][cs-stats] and [usage API][cs-usage-api] pages.

- **Free plan (Developer).** $0 a month, 3,000,000 request units, 25 requests a second, one
  project. "Chainstack charges 1 RU per request" whatever the method (2 on archive nodes, which the
  free plan lacks). Past the quota, the pricing page says requests "continue at a per-1M-RU overage
  rate rather than being blocked" ($20 a million on Developer); the quotas page sends emails at 80%
  and 100% and does not say what happens with extra usage off. Next tier, Growth: $49 a month ($40
  billed yearly), 20 million RU, 250 requests a second, $15 a million over.
- **Request types.** The methods page marks `candleSnapshot`, `metaAndAssetCtxs`,
  `spotMetaAndAssetCtxs`, `allMids`, `fundingHistory`, `portfolio`, `userFills`,
  `userFillsByTime`, `userFunding` and `userNonFundingLedgerUpdates` "Hyperliquid public RPC":
  "These methods are currently only available on the public Hyperliquid infrastructure." The
  `candleSnapshot` and `metaAndAssetCtxs` pages add: "It is not available through Chainstack, as
  the open-source node implementation does not support it yet." Chainstack serves `meta`,
  `spotMeta`, `clearinghouseState` and `spotClearinghouseState`, so it could carry three of the
  wallet reads; every market data read, which is what Hyperliquid refuses, would still leave from
  Cloudflare's shared IPs.
- **WebSocket.** Only HyperEVM's (`eth_subscribe` on `/evm`), billed 1 RU a subscription plus 1 a
  message. No HyperCore socket: `candle` and `activeAssetCtx` stay on Hyperliquid's.
- **Volume against the allowance.** Dexera makes about 5,240 info requests a day, about 157,000 a
  month (plan, "Volume"): 5% of the free quota, or about 37% with the alert job reading its 20
  ranges every minute.
- **Terms** ([terms][cs-tos], updated June 2026). Services are for "Customer's internal business
  purposes" (§3.1(a), §4.2), and a customer may not "make Chainstack Services available to any third
  party" (§4.2). Showing data a server read to Dexera's users is not addressed either way. "Upon
  Chainstack's request" Dexera would publish a "Powered by Chainstack" logo (§3.8). The free plan is
  provided as is and may be suspended (§2.4, §2.6).
- **Quota visibility.** The console's statistics and per-node usage pages, and a platform API
  (`GET /v2/reporting/node-usage/`, a separate key, 60 requests a minute), report request units per
  node by day or hour. No documented reply header gives the remaining quota.
- **Configuration.** The key is in the path:
  `https://hyperliquid-mainnet.core.chainstack.com/<key>/info`, which would make the whole info URL
  a secret. `HYPERLIQUID_WS_URL` would stay on Hyperliquid.

Verdict: not adopted. The allowance and price fit, but the requests Hyperliquid refuses cannot be
sent through it.

### QuickNode (for comparison, not evaluated in full)

Its [info methods][qn-methods] list `metaAndAssetCtxs`, `spotMetaAndAssetCtxs`, `allMids`,
`candleSnapshot` and `fundingHistory` as available, and its [Hyperliquid pricing][qn-pricing] says
"`/info` methods cost 20 API credits per request" and that `/info` works "on every plan, including
the free trial"; a HyperCore WebSocket needs the Build plan or higher. Its FAQ says "Quicknode runs
its own dedicated HyperCore node." The plan figures (credits a month, requests a second, Build's
price) were on a pricing page that answered 404 on 2026-12-12, so whether about 3 million credits a
month (23 million with the alert job at its cap) fit a free or cheap plan is not known.

## Consequences

- Scheduled syncs, alerts, funding and tickers stop failing for other tenants' traffic, and the
  endpoint's own limit becomes the bound Dexera plans against. With B2, the relay's IP also holds
  Hyperliquid's 10 sockets for Dexera alone.
- Cloudflare usage is unchanged: the same subrequests, to another host. Tunnel is "available on all
  plans" and Workers VPC is free during its beta; whether Access's service tokens fit the Zero Trust
  free plan is checked before building. B2 adds a monthly bill outside Cloudflare; B1 costs nothing
  inside a free tier.
- A host Dexera runs (B2) or a third party (B1) joins the path to market data. The direct fallback
  keeps today's behaviour when it fails.
- Rollback is unsetting the variables, then deleting the secrets, the tunnel and the VM or account.

## Alternatives considered

- **Leave it.** Free, but 429s keep coming whenever other tenants fill the shared IP.
- **A Durable Object gateway and cache.** Shares fetches and caches across isolates, but egresses
  from the same shared space.
- **Cloudflare Containers.** Not checked for a dedicated outbound IP; nothing read so far promises
  one, so it is assumed to share Cloudflare's egress until a page says otherwise.
- **Cloudflare dedicated egress.** Enterprise only, and not documented for Worker subrequests.
- **The relay on a public port with a bearer token.** Works, but exposes a proxy to the internet;
  the Tunnel removes the open port for the cost of running `cloudflared`.
- **An own non-validating Hyperliquid node.** Removes every limit, at the cost of a large machine
  to run for a small read volume.

[hl-limits]: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits
[cf-ips]: https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/
[cf-gateway]: https://developers.cloudflare.com/cloudflare-one/traffic-controls/egress-policies/dedicated-egress-ips/
[cf-smart-shield]: https://developers.cloudflare.com/smart-shield/configuration/dedicated-egress-ips/
[cf-do-location]: https://developers.cloudflare.com/durable-objects/reference/data-location/
[cf-tunnel]: https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/
[cf-access]: https://developers.cloudflare.com/cloudflare-one/access-controls/policies/
[cf-vpc]: https://developers.cloudflare.com/workers-vpc/
[cf-service-tokens]: https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/
[qn-methods]: https://www.quicknode.com/docs/hyperliquid/info-endpoints
[qn-pricing]: https://www.quicknode.com/docs/hyperliquid/pricing
[cs-candles]: https://docs.chainstack.com/reference/hyperliquid-info-candle-snapshot
[cs-methods]: https://docs.chainstack.com/docs/hyperliquid-methods
[cs-pricing]: https://chainstack.com/pricing/
[cs-ru]: https://docs.chainstack.com/docs/request-units
[cs-quotas]: https://docs.chainstack.com/docs/quotas
[cs-tos]: https://chainstack.com/tos/
[cs-stats]: https://docs.chainstack.com/docs/see-statistics
[cs-usage-api]: https://docs.chainstack.com/reference/chainstack-platform-api-v2-list-node-usage
