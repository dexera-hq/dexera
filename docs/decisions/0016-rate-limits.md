# ADR 0016: Rate limits by default

Owner: Dexera maintainers | Reviewed: 2026-12-11

Status: accepted on 2026-11-30 for what is built, by the owner's request: "start introducing rate
limiting behavior in our app (but which feel very good to the user, to really prevent
useless/harmful spamming, so a real limiting, not just to play around our limits, something like
real apps does, and not only to messages, but to everything that makes sense, and it should be a
default from now on". The owner accepted the edge rule the same day; the other proposals at the end each need
their decision.

## Decision

- **Every route has a limit.** `api!` in `lib.rs` takes a policy with each handler: one of eight
  classes or `Exempt` with its reason. A route without one does not compile, and a test fails on
  an exemption it does not list. One layer, `limits::enforce`, applies them.
- **One table.** `limits/table.rs` holds every limit: its allowance, what the person reads, and why
  that number. How it is counted is its type: a `Class` or `Action` is spent in memory, an `Exact`
  can only become a `Window`, so neither can be used where the other belongs. It is exported with the contract (`API_RATE_LIMITS`, and
  `x-dexera-limit` on each operation), with each limit's words, so clients copy nothing. Nothing depends on it being secret.
- **Two mechanisms.** _Memory_: token buckets in the isolate, no storage. _Exact_: counted by the
  D1 statement that does the work, so parallel requests cannot pass together. A store takes the
  `Window` and answers an `Admission`: done, or `Full` with the limit that refused and until when.
  A row exactly as old as the window no longer counts, so a retry at the promised moment passes.
- **Who is counted.** The account, whichever session or network it uses. Without one, the
  visitor's network as the existing keyed digest (IPv4 address, IPv6 /64). A session the isolate
  has not seen yet counts for its network until it proves real, so made up tokens run out before
  they cost D1 reads. Addresses are never stored or logged.
- **Streams.** An account holds at most 24 of each stream an isolate serves: a dozen tabs and
  devices, and as many closed moments ago, since workerd drops a stream whose reader left only at
  its next write, up to 15 seconds later (measured). One more ends the one quiet for longest, with
  an error event saying to come back in 20 seconds. A refusal instead would punish the page the
  person just opened.
- **Waits are honest.** Every refusal is a 429 `rate_limited` with `Retry-After` and
  `retry_after_seconds`. An account that keeps asking through 30 refusals, those
  within a quarter second counting once, waits longer each time, up
  to ten minutes, in that class alone. Networks are never escalated: one visitor must not lock out
  an office or a phone network.
- **Actions have their own limits on top.** A handler spends its action's allowance
  (`AppState::spend`) before it touches storage: edits, reactions, typing, people mentioned, rooms
  created, alerts and watchlists saved, pictures, assistant replies. The same text of 16 characters
  or more a fourth time in a minute, and more than 30 accounts a day from one network, are refused
  by the statement that stores them.
- **Nothing is written for nothing.** Setting a reaction to what it is, or saving an edit without a
  change, writes no row. An edit sends its 50 newest replies again, not all of them; a deletion
  still sends all.
- **Short waits are sat out, long ones are shown.** The web client waits and repeats a refused
  request while the wait is at most ten seconds, twice, with jitter, except a POST, which might do
  its work when the person no longer expects it, and typing, which would be untrue by then. Streams
  reconnect after the wait. A longer wait counts down where the action was, keeps what was typed,
  blocks only that action, and ends by itself.
- **The page gets there first.** It counts its own messages against the same numbers and says when
  the next may go before the API has to; it sends a run of reaction toggles as one.
- **The network limit on new accounts answers after the code**, with the same words for any address,
  so it says nothing about who has an account.

## When the limiter cannot answer

| Class                                 | Behavior                                                             |
| ------------------------------------- | -------------------------------------------------------------------- |
| Read, asset, stream, write, post, ... | Open. Memory cannot fail; without an account or address they pass    |
| Auth, anonymous                       | Open without an address; the exact limits per email address remain   |
| Exact limits                          | Closed. The count is in the statement that does the work: no D1, 503 |
| Sign out, liveness                    | Exempt                                                               |
| Crons and ingestion                   | Never reach the router, so nothing limits them                       |

## Mechanisms compared

Cloudflare's documentation was read on 2026-11-30; nothing was deployed to check it.

| Mechanism                                                                                            | Cost on our plan                                                              | Accuracy                                              | Verdict                                        |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------- |
| Isolate memory, token bucket                                                                         | None. A few microseconds of CPU                                               | Per isolate; forgotten when it stops                  | Used for floods                                |
| Isolate memory, sliding log                                                                          | None, but memory grows with the allowance                                     | As above                                              | A token bucket is two numbers for the same end |
| D1, a row a request                                                                                  | 2 to 4 rows written a request with its indexes: 25,000 requests spend the day | Exact                                                 | Refused: it would be the flood                 |
| D1, the rows the work already writes                                                                 | Indexed reads only                                                            | Exact                                                 | Used where exactness matters                   |
| [Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) | No price or plan is documented for it; availability on ours is **unverified** | Per location, eventually consistent, 10 or 60 seconds | Proposal 1                                     |
| [Durable Objects, SQLite](https://developers.cloudflare.com/durable-objects/platform/pricing/)       | Free: 100,000 requests, 13,000 GB-s and 100,000 rows written a day (note 1)   | Exact, worldwide                                      | Proposal 2                                     |
| [WAF rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/)                 | Free: one rule, by path and IP, 10 second period and 10 second block          | Per data center, before any Worker runs               | Proposal 3                                     |

A memory limit is therefore a floor, not a promise: an account reaching several isolates gets the
allowance in each. It stops loops and scripts where they land, at no cost. What must not be passed
(codes, passwords, names, posts) is exact.

## What other apps do

| App                                                                                       | Taken                                                                                             |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [Discord](https://docs.discord.com/developers/topics/rate-limits.md)                      | A bucket per action so one full bucket blocks nothing else; honest `Retry-After`; slow mode       |
| [Slack](https://docs.slack.dev/apis/web-api/rate-limits)                                  | About one message a second with short bursts; named tiers; typing and reactions are cheap         |
| [GitHub](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) | Content creation has its own minute (80) and hour (500) limits; web and API share them            |
| [Stripe](https://stripe.com/blog/rate-limiters)                                           | Token buckets; a separate limit on things open at once; ask clients to back off with jitter       |
| [Linear](https://linear.app/developers/rate-limiting)                                     | Constant refill rather than a window that opens all at once                                       |
| X                                                                                         | Not read (its help page blocks automated reading); from general knowledge, duplicates are refused |

Not taken: Discord's temporary bans of an address for many invalid requests (shared networks), and
remaining-allowance headers on every answer (clients have the table and pace themselves).

## Trading, later

Nothing is built for it. Orders and automated strategies will need limits of another kind: part of
the bounded execution authority a person grants, per wallet and market, exact and durable, failing
closed, never escalated or retried by a page, and independent of these. Passing a limit here must
never be a reason an order is accepted.

Note 1, 2026-12-09: on Workers Paid ([ADR 0022](0022-workers-paid.md)) Durable Objects include 1
million requests and 400,000 GB-s a month, then $0.15 a million and $12.50 a million GB-s, and the
Workers spend limit covers them separately. The WAF row is the zone's plan, which Workers Paid
does not change.

Note 2, 2026-12-11: the free plan's custom rules have no regular expressions (`matches` needs
Business), so the rule is the `contains` operator and the `starts_with` and `ends_with` functions on the lowercased path, about
1,500 of the 4,096 characters an expression may have. It was added once 404s from scanners passed
half of the web Worker's requests (the trigger in the tech debt list).

## The edge

`scripts/firewall.mjs` holds the zone's one free rate limiting rule: 60 requests in 10 seconds from
one address to `/api/auth/`, then a block of 10 seconds, before any Worker request is spent. It
leaves out `/api/auth/session`: signing out shares that path, and the free plan cannot match by
method.

It also holds one of the free plan's five custom rules, which blocks paths only scanners ask for:
dotfiles (except `/.well-known/`), PHP, WordPress, `cgi-bin`, and endings such as `.env`, `.sql`,
`.bak`, `.yml` and archives (note 2). A blocked request is answered by Cloudflare and is not billed.
The patterns come from the web Worker's 404s in production: 6,057 in the week to 2026-12-11, of
which they match 79%. No Dexera path has any of them, which a test checks against every page,
route handler and public file, with the API's ID shapes in dynamic segments. The rest (missing
`favicon.ico` and `robots.txt`, single words such as `/info`, stale `/_next` chunks, `.json` names)
are too close to real paths to block safely and stay ordinary 404s. It was applied to `usedexera.com` on 2026-12-11
with `pnpm firewall apply` and read back. Pages, `/api/health`, `/_next` and public assets still
answered 200 and `/.well-known/security.txt` the Worker's 404, while `/.env`, `/.git/config`,
`/wp-login.php` and `/backup.sql` got Cloudflare's block page (403).

`pnpm firewall show` prints both rules, `pnpm firewall` reports drift and `pnpm firewall apply`
repairs it; a person runs them, with a token of their own, so the deploy token does not gain control
of the firewall. The web client reads the edge's 429, which is a page, as a limit with its wait.

## Proposals, each needing the owner's decision

1. **Rate Limiting binding** for the anonymous and auth classes. It would make floods from one
   network count across a location's isolates. Cost: one more binding per limit, and 10 or 60 second
   windows without a wait to report. First confirm on a scratch Worker that the plan has it.
2. **Durable Objects** for streams per account and hourly write budgets. One object an account, one
   request per stream open or write, no polling: within what Workers Paid includes up to about 1
   million such requests a month (note 1), shared with whatever else uses them. The only exact answer across isolates.
3. **The one free WAF rule** on `/api/auth/`: accepted by the owner on 2026-11-30, see above.
