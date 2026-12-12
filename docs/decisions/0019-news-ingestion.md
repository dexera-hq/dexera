# ADR 0019: News ingestion, its licence, and the shape of every later source

Owner: Dexera maintainers | Reviewed: 2026-12-12

Status: accepted on 2026-12-07 by the owner's request to build Intelligence ("the core and the love
of Dexera") on a news pipeline that starts with investingLive's RSS feeds and is the foundation
for many later data sources. Resolves the "News ingestion" row of [open decisions](open.md) for
its first source. It grants no execution authority: news, and everything Dexera derives from it,
is untrusted context.

## Context

Intelligence had no data: the assistant cited simulated headlines from `mock::assistant`. The owner
wants articles ingested periodically, classified, rewritten in Dexera's voice, and tied to the
markets they may influence, with the classification later done by "JEV" (which the owner will
define) and the rewriting later done by a model. After news come other sources that explain market
moves: pipelines, flights, seasonality, COT reports. Everything runs on Cloudflare's free plan
(about 10 ms of CPU, 50 subrequests and 50 D1 queries an invocation, 100,000 D1 rows written and
5 million read a day across both databases), where CPU is the main production risk
([#200](https://github.com/dexera-hq/dexera/pull/200)). The repository and the product are public.

## What investingLive allows (read 2026-12-07)

- **Feeds.** [investinglive.com/rss](https://investinglive.com/rss/) (formerly ForexLive) lists
  `/feed/` (every story) and the sections `/feed/news/`, `/feed/centralbank/`,
  `/feed/cryptocurrency/`, `/feed/technicalanalysis/`, `/feed/forexorders/` and
  `/feed/education/`, plus a Spanish set. Each is RSS 2.0 with the latest 25 items. Every item of
  a section feed that was recent enough also appeared in `/feed/`, so `/feed/` alone sees every
  story. Items carry a title, link, guid (the link), date, byline, section and the **whole
  article** as HTML in `description`. Documents are 130 to 280 KB. The CDN caches them for five
  minutes (`s-maxage=300`), sends a weak ETag and answers `If-None-Match` with 304. On a Sunday
  `/feed/` held 6.5 hours of stories. On a weekday its 25 items cover a few hours.
- **Terms.** Each feed says `Copyright 2026 Investinglive.com`. The
  [terms of use](https://investinglive.com/terms-of-use/) say the content "must not be copied,
  transmitted and/or published in any form whatsoever and/or make any commercial and/or
  non-personal use ... without the Company's prior written consent", and grant no licence to the
  trademark. Nothing grants a licence for the feeds. `robots.txt` allows general crawlers on
  `/feed/` but disallows AI crawlers (ClaudeBot, GPTBot and others) everywhere.
- **Conclusion.** Dexera may read the public feed and link to stories, the use feeds are published
  for, but may not store, republish or rewrite the article text. Dexera stores and shows the
  **headline, link, publication time, byline and section**, which identify a story and send people
  to it, always linked (the headline is the link), and everything else it shows is its own:
  categories, the impact assessment and a summary written from them. The `description` is read
  once, in memory, to classify the story, and is never stored, logged or shown. Rewriting their
  text with a model is out: it needs investingLive's written consent, and their `robots.txt` makes
  their position on AI plain. Showing more (an excerpt) needs the same consent. Even headlines
  are their work. If investingLive objects, `NEWS` is unset and the stored rows deleted.

## Decision

**A source is an adapter.** `intelligence::source::SourceDescriptor` holds a source's id, name,
kind (`rss`), home and feed URLs, cadence, the hosts its links may point to, the largest document
read, and its `Licence` (the fields stored, whether rewriting is allowed, the terms and a note
people read). Every source today stores `source::IDENTIFYING` (headline, link, time, byline and
section) and is read at `source::CADENCE`, the news cron's interval, which
`tests/write_budget.rs` holds to it. Its `parse` turns one fetched document into checked `SourceItem`s. Everything
after (dedup, the stages, storage, routes, the page) is shared.

- `INVESTINGLIVE` reads `/feed/` and skips the Education section (lessons, not news).
- `SIMULATED` (`mock::news`) is a made-up wire for offline development and the browser tests: a
  new story every 20 minutes, the latest 25, links to `news.example.com`, an ETag that changes with
  the newest story. `NEWS=mock` selects it, locally only ([ADR 0006](0006-mock-providers.md)).
- `NEWS` (`investinglive`, `mock` or unset) chooses the source. Unset leaves the routes at 503 and
  the cron idle. One source is configured at a time today.

**Fetching.** One `FeedTransport::get` per run: a conditional GET with the last document's ETag and
`Last-Modified`, an 8 second timeout, redirects refused, and the body read in chunks up to the
source's `max_bytes` (1 MiB). A 304 costs no parsing.

**Untrusted XML.** `intelligence::rss` is a strict reader over `quick-xml` (already a dependency,
for logos): the root must be `rss`, tags must match, a document type declaration refuses the
feed, so no entity of the feed's own is ever expanded, only XML's five entities and character
references are read, every field is capped as it is read (title 1 KiB, links 2 KiB, description
12 KiB, short fields 200 bytes) and reading stops after 60 items. An item needs a title, a date in
the last 30 days (and at most 10 minutes ahead), and an `https` link of at most 2 KiB on the
source's own host. A longer link is refused, never cut. The rest are counted and skipped. The
RFC 822 dates of feeds are read and written in one place (`rss::parse_date`, `rss::format_date`,
over `clock::CivilDate`), so the simulated wire writes what the reader reads. Text is never rendered as HTML: the API returns plain strings, the
page renders them as text, and the only link is the checked `url`.

**Dedup.** An article's id is the first 16 bytes of SHA-256 over the source and its guid (or link),
trailing slash removed. A run asks which of the document's ids are stored (one query) and runs the
stages on new ones only. The writes use `ON CONFLICT DO NOTHING`, so overlapping or repeated runs
store each story once.

**Three seams, each with a deterministic first implementation and a version stored with every
article (`Provenance`).**

- `Classifier` (`KeywordClassifier`, `keywords-1`): Dexera's nine `NewsCategory` values from one
  dictionary (`lexicon::CATEGORY_TERMS`), headline words three times a body word, the source's
  section as a hint, one to three categories. JEV replaces it behind the same trait.
- `ImpactModel` (`LexiconImpact`, `lexicon-2`): for each tracked market (`lexicon::TRACKED`: 73
  Hyperliquid perpetuals news can name without doubt, by full name where the symbol is a common
  word, gold as `PAXG-PERP`, and where two terms start at the same word the longer counts, so "bitcoin
  cash" is not Bitcoin) a `MarketImpact` of direction (up, down, mixed,
  unclear), strength, horizon, confidence and the dictionary terms behind it. Named markets take the
  tone of the headline, then the body. Unnamed markets move only through two explained channels:
  rate language moves Bitcoin, Ether and gold, and conflict language moves Bitcoin and Ether one way
  and gold the other. Confidence is at most 70, and 40 for the channels. It is **never a trading
  signal**: nothing reads it to place, size or allow an order.
- `Rewriter` (`NormalizingRewriter`, `normalize-2`): tidies the source's headline (whitespace,
  shouting, wire prefixes, 200 characters) and writes the summary from Dexera's classification
  and impact only, without naming the source (`normalize-1` ended by naming it). A model plugs in here once a source's licence allows rewriting
  (`Licence::rewriting`).

**Storage** is in the market database (`MARKET_DB`, `market-migrations/0003_news.sql`), with the
other stored market data, so the account database's backups stay small: `news_articles` (Dexera's
own reading as JSON in `detail`, the category set as bits), `news_topics` and `news_impacts` (one
row per category or market, clustered by it and indexed by time, so a filtered page and the
overview read by index), and `news_sources` (one row per source: status, validators, failures and
the day's count). Statements are in `intelligence::sql` and run over the real migrations in
`tests/harness/news.test.mjs`. Every page shares one set of filters, and a page ends at
`ArticleFilter::page_end`, the earlier of its cursor and the end of its span, which the memory
and D1 stores both read. Articles are kept 90 days, and the daily cron deletes older ones.

**Routes** (session required, `read` limit each): `GET /v1/intelligence/articles` (a required
span, `since_ms` to `until_ms`, of at most 25 hours, then filters: categories, markets (any of
several) and source, with a cursor and at most 50),
`GET /v1/intelligence/articles/{article}` and `GET /v1/intelligence/overview?start_ms&end_ms`
(every tracked market and category bucketed by hour over a span of at most 25 hours, the reader's
day, and the stories of each hour counted once however many topics they are in. It is the same for everyone, so each isolate keeps the last eight spans a minute. A span may
start up to five minutes after the API's clock, so a reader whose clock runs ahead still gets its
new day). The span bounds what a page reads whichever index serves it: with at most 300 articles a
source a day, a page with several markets or categories touches at most a day of rows. Sources and their
run status are not served: the page does not name them, and `news_ingested` logs each run.

**Bounds of a run** (`*/5 * * * *`, an invocation of its own so the per-minute market ingester's
CPU is not shared): one fetch, at most three D1 statements (state, known ids, one batch), at most
20 new articles (about 0.15 ms each natively; 10 until Workers Paid, ADR 0022), at most 300
articles a source a day. Room goes to
items the rewriter can present, and the day's count grows by the rows the run actually inserted,
so an overlapping run does not count the same article twice.

## Budget on the free plan

Since 2026-12-09 the account is on Workers Paid ([ADR 0022](0022-workers-paid.md)): the bounds
below stand as Dexera's own, the 10 ms and 50 statement limits are gone, and the scheduled jobs'
writes count against [the budgets](../engineering/deployment.md#plan-and-budgets) rather than the
50,000 rows this section names.

| Measure              | Typical                                                                                                | Worst case                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| Rows written a day   | ~150 stories × ~10 rows + 288 state rows ≈ 1,800, plus as many deleted by expiry                       | 300 × 21 + 288 = 6,588 (`tests/write_budget.rs`) |
| Rows read a day      | ingester ≈ 5,000, a page view ≈ 600 (a page of 31, the day's overview ≈ 520 once a minute per isolate) | overview read capped at 6,000 rows per table     |
| CPU a run            | 304: a fetch and two statements. New stories: parse (~0.2 ms natively for 150 KB) and ~0.15 ms an item | 10 items and a 1 MiB document                    |
| Subrequests, queries | 1 fetch, 2 to 3 statements                                                                             | the same                                         |

21 rows is measured: a local D1 counts exactly that for an article with three categories and six
impacts. With the market ingester's 43,200, the scheduled jobs' worst case is 49,788 of the 50,000
`write_budget.rs` allows them. The CPU figures are native. The Worker's are unmeasured until
production logs `news_ingested`.

## How a later source plugs in

[ADR 0020](0020-market-context-sources.md) followed this for positioning, statistics and the
calendar, and generalized the descriptor, the state table (`intel_sources`) and the transport
(`SourceTransport`) in place.

Pipelines, flight trackers, seasonality and COT reports are not articles. Each new kind adds:

1. A `SourceId` value and a `SourceDescriptor` with its licence, listed in `source::SOURCES`
   (ADR 0020 replaced the `SourceKind` enum with that list).
2. An adapter that parses its document into checked items of its kind (a series of observations
   rather than a headline), behind the same `FeedTransport` (or a JSON variant of it).
3. Its own stage implementations where words do not apply (an `ImpactModel` reading a series
   against a seasonal norm, say), each versioned in `Provenance`.
4. A table per kind in the market database, keyed by source and time like `news_impacts`, with its
   rows per item measured in the harness and its daily cap added to `write_budget.rs`.
5. A cron entry only if its cadence differs. Otherwise the news run reads it.

The page shows what was read, not where from: a new adapter's stories appear in the feed, the
markets and the topics without a UI change.

## Alternatives

- **Store and show the article text, or an excerpt.** Clearer, but the terms forbid it without
  written consent.
- **Rewrite with a model.** Out without consent and paid models. It stays behind `Rewriter`.
- **Every section feed.** Six fetches a run for items `/feed/` already holds.
- **A queue or Durable Object.** Not needed for one fetch every five minutes, and each needs a decision
  of its own.
- **Polling every minute.** The CDN holds the document for five minutes, so faster polling reads
  nothing new.

## Consequences

- Intelligence has real, cited news in production and an offline mock locally, and the assistant can
  later cite it instead of simulated headlines.
- What people see of a story is its headline and Dexera's reading. To read it they follow the link.
- Keyword classification and impact are rough. They are labelled with their model's version and
  capped confidence, and JEV or a model replaces them without a schema change.
- Open for the owner: JEV, AI rewriting (consent and a paid model), more sources, and asking
  investingLive for written permission to show excerpts. Amended 2026-12-12 by
  [ADR 0029](0029-ai-through-openrouter.md): Perplexity Decider (free) classifies instead of JEV,
  a model rewrites only where `FeedSource::rewriting` allows, and a model reads only a story's
  headline and section unless `FeedSource::model_input` allows its text. Models are off until the
  owner turns them on.
