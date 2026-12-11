# ADR 0026: Hyperliquid egress Dexera owns

Owner: Dexera maintainers | Reviewed: 2026-12-11

Status: proposed on 2026-12-11. Waits for the owner to choose between a keyed provider endpoint and
an own relay, or to decline both. Would amend the consequences of
[ADR 0011](0011-hyperliquid-market-data.md) and resolve the shared-IP part of the "More market data
venues" row of [open decisions](open.md). The work is planned in
[Hyperliquid egress](../plans/active/hyperliquid-egress.md).

## Context

Hyperliquid limits REST info requests to 1,200 weight a minute an IP and WebSockets to 10
connections an IP ([rate limits][hl-limits]). Workers reach it from Cloudflare's shared egress
space ([IP addresses][cf-ips]), so other tenants spend the same budget. Production has logged HTTP
429s (`hyperliquid_rejected`) every day since 2026-12-04, 15 to 78 a day in logs that keep about
one invocation in ten, with failed candle and catalog syncs. Dexera's own worst minute is about 600
weight and a typical one about 210, so its own traffic is not what passes the limit.

Cloudflare sells dedicated egress IPs only as Enterprise add-ons, for Gateway traffic and for
traffic to a customer's own origin ([Gateway][cf-gateway], [dedicated CDN egress][cf-smart-shield]),
not for a Worker's `fetch` on Workers Paid. A Durable Object runs in one place
([data location][cf-do-location]), but nothing documented gives it its own IP. Durable Objects are
not used today, and a $0.01 spend policy blocks them past what Workers Paid includes.

The plan's stage 1 (retries with jitter, stale values on failure, the catalog hourly, failures
named by caller) needs no decision and lowers the impact. It cannot remove the cause.

## Proposed decision

Send Dexera's Hyperliquid reads through one endpoint whose limit is Dexera's own, configured by
`HYPERLIQUID_INFO_URL`, `HYPERLIQUID_WS_URL` and an optional `HYPERLIQUID_CREDENTIAL` secret, with
Hyperliquid directly as the fallback for any request the endpoint fails or refuses. Replies stay
untrusted and pass the adapter's validation. The Worker keeps a ceiling under the endpoint's limit.
The owner picks one:

- **B1, a keyed provider** (recommended if its terms fit). A provider that serves Hyperliquid's
  `/info` requests with a per-key limit ([QuickNode][qn-info], [Chainstack][cs-candles] and
  others). No host to run, free tiers exist. Before adopting: its free tier covers about 100
  requests a minute, it serves every request type Dexera uses, and its terms allow showing the data
  inside Dexera. Adds a vendor and a secret.
- **B2, an own relay.** A minimal forwarder in the repository (Rust), on a small VM with a
  dedicated IPv4 at a provider the owner chooses, about $4 to $6 a month outside Cloudflare's bill.
  It forwards only `POST /info` and the WebSocket path to Hyperliquid, requires a bearer token,
  caps bodies, logs counts only and enforces 1,000 weight a minute itself. Adds a host to secure
  and patch.

A Durable Object gateway is not adopted for this: it would add a runtime and a spend risk without a
documented change of IP. A Durable Object holding one shared Hyperliquid socket stays a separate
decision, taken only if stage 1 shows streams refused for the 10 sockets an IP.

## Consequences

- Scheduled syncs, alerts, funding and tickers stop failing for other tenants' traffic, and the
  endpoint's own limit becomes the bound Dexera plans against.
- Cloudflare usage is unchanged: the same subrequests, to another host. B1 costs nothing inside a
  free tier; B2 adds a monthly bill outside Cloudflare.
- A third party (B1) or a host Dexera runs (B2) joins the path to market data. The direct fallback
  keeps today's behaviour when it fails.
- Rollback is unsetting the variables, then deleting the secret and closing the account or VM.

## Alternatives considered

- **Stage 1 alone.** Free, but 429s keep coming whenever other tenants fill the shared IP.
- **A Durable Object gateway and cache.** Shares fetches and caches across isolates, but egresses
  from the same shared space.
- **Cloudflare dedicated egress.** Enterprise only, and not documented for Worker subrequests.
- **An own non-validating Hyperliquid node.** Removes every limit, at the cost of a large machine
  to run for a small read volume.

[hl-limits]: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits
[cf-ips]: https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/
[cf-gateway]: https://developers.cloudflare.com/cloudflare-one/traffic-controls/egress-policies/dedicated-egress-ips/
[cf-smart-shield]: https://developers.cloudflare.com/smart-shield/configuration/dedicated-egress-ips/
[cf-do-location]: https://developers.cloudflare.com/durable-objects/reference/data-location/
[qn-info]: https://www.quicknode.com/docs/hyperliquid/info-endpoints/candleSnapshot
[cs-candles]: https://docs.chainstack.com/reference/hyperliquid-info-candle-snapshot
