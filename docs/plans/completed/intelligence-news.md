# Intelligence and news

Owner: Dexera maintainers | Reviewed: 2026-12-09

## Objective

Give `/dashboard/intelligence` its first real data: stories from investingLive's RSS feed,
ingested every five minutes, classified into Dexera's categories, tied to the Hyperliquid markets
they may move, and shown a day at a time on a page with tabs for the feed, markets and topics. The
pipeline is the base later sources (pipelines, flights, seasonality, COT) plug into
([ADR 0019](../../decisions/0019-news-ingestion.md)).

Out of scope: JEV, rewriting with a model, sources other than investingLive and the simulated wire,
the assistant citing stored news, and any use of impact in trading.

## Acceptance criteria

- The licence conclusion is recorded and the pipeline stores only what it allows (headline, link,
  time, byline, section and Dexera's own reading). No article text is in storage, logs or fixtures.
- The `*/5` cron ingests the real feed and the simulated wire locally. A repeated run stores
  nothing twice and a 304 parses nothing. Unreachable, refused, oversized, malformed and
  non-UTF-8 feeds, bad items and a store outage each leave a recorded status and recover.
- Each run makes one fetch and at most three D1 statements, stores at most 10 articles, and a
  source at most 300 a day. `tests/write_budget.rs` holds the scheduled jobs under 50,000 rows.
- `/dashboard/intelligence` works with real data on desktop and phone, light and dark: Feed,
  Markets and Topics tabs, a day picker, topic and market filters, an article view whose headline
  links to the story with links into the terminal, and Skullet loading, empty and error states. The page does
  not name its sources. The tab, the filters and the row style persist in a cookie and are read on
  the server.
- Impact is labelled as Dexera's reading with its capped confidence. Nothing trades on it.
- `pnpm check`, `pnpm build` and `pnpm smoke` pass, with unit, harness and browser tests for the
  above, and CI is green on the pull requests.

## Steps

1. Research and decision: feeds, terms, robots.txt, budget ([ADR 0019](../../decisions/0019-news-ingestion.md)). Done.
2. API: `intelligence` domain (`rss`, `source`, `text`, `lexicon`, `classify`, `impact`,
   `rewrite`, `store`, `ingest`, `sql`), `market-migrations/0003_news.sql`, the D1 store, the
   Worker's feed transport, the `*/5` cron and the expiry in the daily cron, `NEWS` setting,
   simulated wire (`mock::news`), four read routes. Done, with evidence below.
3. Web: route handlers, the page, its tabs and filters, the preference cookie, nav entry. Done
   (stacked pull request).
4. Browser tests on desktop and phone against the simulated wire (`tests/e2e/intelligence.spec.ts`).
   Done.
5. Docs: architecture, backend and frontend guides, README, UI sources. Done.
6. Review: a day picker replaces the 24 hour and 7 day windows (`until_ms` on articles, any span
   up to 25 hours on the overview), topic and market menus with the day's counts replace the
   selects, the Sources tab and `GET /v1/intelligence/sources` are gone, the story drops its
   byline, source link and provenance (its headline links out) and the summary no longer names the
   source (`normalize-2`), and Markets and Topics are redrawn. Then: the menus pick several topics
   and markets (`markets=` on articles), the story drops its topic tags, every tracked market has a
   card on Markets (quiet ones in the same shape), cards lift on hover and read out the hour under
   the pointer, and the dictionary tracks 73 Hyperliquid perpetuals (`lexicon-2`). Then: Markets
   has its own Markets menu and a switch for quiet markets and draws only the cards near the view,
   and Topics becomes stat tiles and a topic by hour heatmap. The day strip becomes one control
   that steps a day, opens a calendar with jumps, and offers a way back to today. Done.
7. Confirm the Worker's CPU per run from production. Done on 2026-12-09
   ([figures](stream-reads.md#production-reading-2026-12-09)): 289 runs since the deployment,
   P50 13.8 ms, P90 23.9 ms, maximum 93 ms, 72% over the free plan's 10 ms and none cut or failed.
   Runs answered 304 used 2 to 32 ms and runs that stored stories 28 to 31 ms, so most of a run is the
   invocation, not the feed. After #240 relaxed its caps (read 2026-12-11,
   [figures](stream-reads.md#production-reading-2026-12-11)): 380 runs, P50 18.0 ms, P99 54.8 ms,
   at most 70 ms, none cut or failed. News wrote about 1,100 to 1,500 rows a day (1.1 to 1.5%), its source row included. Cutting the per-run cost is
   tracked in [technical debt](../tech-debt.md).

## Decisions

- Store headline and link only, read the body once: the terms forbid republishing.
- `/feed/` alone: each section feed is a subset of it.
- Every five minutes, in its own invocation: the CDN caches the feed five minutes, and the market
  ingester's per-minute run keeps its CPU.
- At most 10 new stories a run, newest first, the rest deferred to the next run. The document's ETag
  is dropped while any are deferred so the next run reads it whole.
- Market database: the stored stories are market data, and the account database's backups stay
  small.
- The overview is the same for everyone and cached a minute per isolate.

## Validation

- `cargo test --workspace` (13 tests in `apps/api/tests/intelligence.rs`, unit tests in each
  module) and both clippy targets: pass.
- `node --test tests/harness/news.test.mjs`: 5 pass, and an article with three categories and six
  impacts writes exactly 21 rows.
- `pnpm dev` with `NEWS=investinglive`, cron triggered by hand on 2026-12-07: the first run read 25
  items, stored 10, skipped 2 (Education) and deferred 13. The next two stored 10 and 3, and the
  following runs answered `unchanged` (304).

## Risks

- A run exceeds 10 ms of CPU most of the time (P50 13.8 ms in production). Cloudflare has not cut
  one; if it does, the run retries five minutes later. Watch `news_ingested` and the scheduled cuts.
- investingLive may change its feed or object to headline use. Unsetting `NEWS` stops it.
- Keyword classification misreads some stories. The page labels it as a first reading.
