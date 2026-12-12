# ADR 0028: Economic calendar in Intelligence

Owner: Dexera maintainers | Reviewed: 2026-12-11

Status: accepted on 2026-12-11 by the owner's request to upgrade Intelligence's Calendar tab into a
full economic calendar comparable to Investing.com, backed by a free Cloudflare Workers-compatible
JSON source behind Dexera's provider adapter seam. Extends
[ADR 0020](0020-market-context-sources.md) without changing the per-market `outlook` catalysts.

## Context

Intelligence's first calendar (`intelligence::calendar`, ADR 0020) listed only six curated kinds
kept in code or read from two central-bank pages: US Fed, ECB and BoJ rate decisions, US CPI and
jobs dates, weekly CFTC positioning releases, and monthly crypto options and futures expiries. It
carried no country or currency filters and no `Actual`, `Forecast`, `Previous` or historical release
figures.

Investing.com itself has no public API, prohibits automated extraction in its Terms of Use, and
protects its endpoints behind Cloudflare bot challenges. A Cloudflare Worker cannot and must not
bypass those controls.

## Survey

| Candidate                          | Coverage & fields                                                                            | Terms, cost and Worker fit                                                                                           | Verdict        |
| ---------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------- |
| `biquote.io/api/calendar`          | ~47 countries; `actual`, `forecast`, `previous`, `revisedPrevious`, `importance`, `/history` | Free, keyless, 15,000 req/min, `ETag`/`304`, commercial display and caching allowed without mandatory credit; no SLA | **Chosen**     |
| Fair Economy / Forex Factory JSON  | Weekly major currencies (`forecast`, `previous`)                                             | Free, 2 req / 5 min; **omits `actual` values**                                                                       | Not sufficient |
| Financial Modeling Prep (`stable`) | Global calendar with actuals/estimates                                                       | Free tier heavily capped; full access starts at $19–$29/mo + API key                                                 | Future swap-in |
| Finnhub Economic Calendar          | Global calendar + 10y history                                                                | Paid tier ($50/mo personal; custom enterprise for commercial)                                                        | Future swap-in |
| FXStreet Economic Calendar API     | Institutional releases + webhooks                                                            | Commercial B2B contract required                                                                                     | Future swap-in |
| Investing.com endpoints / scraping | Full global calendar                                                                         | No official API, prohibited by ToS, blocked by Cloudflare bot mitigation                                             | Rejected       |

## Decision

- **Adapter behind `SourceTransport`** (`intelligence::economic`): `SourceId::EconomicCalendar`
  (`biquote`) configured via `ECONOMIC_CALENDAR` (`biquote`, `mock` locally, or unset). Every field
  is validated on parse (`feed.rs`) and malformed records are skipped without failing the feed. The
  UI never names the provider (ADR 0020).
- **Dedicated 6-minute cron** (`*/6 * * * *`, `Job::EconomicCalendar`, `PAUSE_ECONOMIC_CALENDAR`):
  taking minutes from the existing per-minute market cron would reduce lean market history below its
  `3 × 11,000` rows/day margin (`tests/write_budget.rs`). A dedicated invocation isolates CPU and
  lands newly released `Actual` figures within 1–6 minutes of publication.
- **Two-phase bounded ingestion**:
  1. Every run fetches the active window (`today - 1d` to `today + 7d`) with conditional GET
     (`If-None-Match` / `If-Modified-Since`). Unchanged responses (`304`) write no event rows, and
     `SAVE_ECONOMIC_EVENTS` skips unchanged occurrences (`ON CONFLICT (id) DO UPDATE ... WHERE ...`).
  2. Every 6 hours (`HORIZON_INTERVAL`), a cursor (`HorizonCursor` in `intel_sources.cursor`) sweeps
     one slice per run across `(-30d..-2d)`, `(+8d..+21d)`, `(+22d..+40d)`, `(+41d..+60d)` so each
     run makes at most 2 subrequests.
- **Storage and retention** (`apps/api/market-migrations/0006_economic_calendar.sql`):
  `intel_economic_events` in `dexera-market` with two covering indexes (`(at_ms, id)` and
  `(event_id, at_ms)`). The daily cleanup (`Job::Cleanup`) deletes occurrences older than 365 days.
- **Deduplication and resilient fallback** (`calendar::merge_events`):
  `GET /v1/intelligence/calendar` accepts optional `countries`, `importance`, `sectors` and
  `include_crypto` filters (capped at `MAX_EVENTS = 1,500`). Dexera's crypto-native events
  (`options_expiry`, `futures_expiry`, `positioning_release`) always merge alongside macro releases.
  Built-in Fed/ECB/BoJ/CPI/Jobs placeholders are suppressed on days already covered by a stored
  economic event and appear automatically beyond the synced horizon or during an upstream outage.
- **Per-series history route**: `GET /v1/intelligence/calendar/events/{event_id}` (`READ` rate
  limit) fetches up to 24 historical prints with a bounded 32-entry per-isolate LRU cache
  (`CONTEXT_TTL = 10 min`, zero D1 writes on read) and falls back to stored D1 occurrences with
  `partial: true` when upstream is unreachable.
- **Outlook boundary preserved**: `intelligence::outlook` continues reading only `calendar::next_for`
  over Dexera's curated Fed/ECB/BoJ/CPI/Jobs/expiry schedule.

## Budget (ADR 0022)

| Measure            | Economic calendar (`*/6 * * * *`)                                                   |
| ------------------ | ----------------------------------------------------------------------------------- |
| Runs a day         | 240                                                                                 |
| Rows written a day | Worst-case cap: `2,000 × 5 + 240 = 10,240` (typical: < 500; unchanged rows write 0) |
| Subrequests a run  | 1 (active window, often `304`), or 2 when advancing a horizon slice                 |
| Storage (365 days) | ~20,000 rows ≈ ~5 MB of D1's 5 GB included allowance                                |
| History reads      | 0 D1 writes; 0–1 subrequest per 10 min per cached series (up to 32 series/isolate)  |

Total scheduled worst-case across all Dexera jobs rises from ~43,252 to ~53,492 rows/day against
`SCHEDULED_WRITE_BUDGET = 185,080` rows/day (`tests/write_budget.rs`).

## Consequences

- Traders get an Investing.com-style economic calendar table (a week strip, Impact/Economy/Topic/Search
  filters, beat/miss surprise indicators, revised-previous tooltips, live "Now" divider, and an
  interactive Actual-vs-Forecast historical chart) alongside Dexera's crypto schedules and toggleable
  6-week month board.
- Because `biquote.io` carries no SLA, an upstream outage marks `partial: true` and keeps previously
  stored events plus built-in schedules visible until recovery; another provider can replace or join
  it behind `EconomicCalendarProvider` without changing the D1 schema, API contract, or UI.
