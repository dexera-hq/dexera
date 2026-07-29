# Dexera product context

**Vision:** Make every financial market understandable at a glance.

Dexera is a multi-market intelligence platform launching with Forex. It helps active, self-directed
retail FX traders identify which pairs deserve attention, understand the most credible drivers, and
decide what to research next in minutes—without predicting outcomes or giving personalized advice.

Use this file as concise AI development context. Accepted Notion product decisions and ADRs remain the
source of product and architecture intent; versioned contracts define external and persisted
boundaries; the implementation defines current behavior. Resolve conflicts before changing behavior.

Canonical context:

- [Product](https://app.notion.com/p/3ab4f197ad5d8047bf52f0389c1eee68)
- [Forex MVP PRD](https://app.notion.com/p/3ab4f197ad5d81faa6a1f562d4e0bcf7)
- [Data, Trust & Compliance](https://app.notion.com/p/3ab4f197ad5d818ebedbc6a46bd9529a)
- [Roadmap](https://app.notion.com/p/3ab4f197ad5d81b39bb0c6884c7e492f)
- [Beta Metrics & Experiments](https://app.notion.com/p/3ab4f197ad5d81b7a6f3d7af6562c3d5)
- [Engineering](https://app.notion.com/p/3ab4f197ad5d80c5b1eed3c1ad3c5021)

## Outcome

The Forex MVP is an English-first, responsive, Explorer-first research loop for approximately 20–30
major and liquid cross pairs. Users should be able to determine:

- what is moving now and whether the move is unusual or material
- which credible evidence may explain it and what evidence conflicts or is missing
- when observations were recorded, whether they remain usable, and how scores were calculated
- which pairs, screens, notes, watchlists, or alerts to save for further research

## Principles

- **Provenance first:** retain source identity and traceable evidence for observations and claims.
- **Visible state:** represent delayed, stale, unavailable, and insufficient-evidence states
  explicitly.
- **Current context:** prioritize material changes over raw volume and suppress noise.
- **Determinism:** produce the same arithmetic, ordering, IDs, and replay results from identical
  versioned inputs.
- **Explain every score:** make rankings, regimes, and confidence labels inspectable.
- **Exact boundaries:** use decimal strings in APIs and scaled integers in the Rust/WASM core.
- **Explanation, not prediction:** never turn context into promised outcomes or trading instructions.
- **Licensed handling:** prevent restricted inputs from leaking through fixtures, contracts, logs,
  caches, or explanations.
- **Accessibility:** preserve accessible names, keyboard use, focus, and non-color status cues.
- **Versioned data:** preserve stable IDs, `schema_version`, canonical `BASE/QUOTE` symbols, and UTC
  RFC3339 timestamps.
- **One workflow:** connect discovery, investigation, saving, tracking, and alerts rather than
  shipping isolated widgets.
- **Forex first:** validate retention and monetization in the FX wedge before adding markets.

## Scope

The MVP covers deterministic rankings, Today, FX Explorer, Pair Intelligence, saved screens,
watchlists, notes, immediate in-app alerts, daily email digests, sourced hybrid explanations, and
Free/Pro entitlements. Supported initial alerts are volatility expansion, regime change, and upcoming
high-impact events.

The MVP does not provide personalized advice or suitability decisions, broker connectivity, trade
execution, a public market-data redistribution API, unsupported forecasts, price targets, fabricated
explanations, non-FX markets, or MCP access. These exclusions define the MVP rather than the permanent
product horizon; future capabilities require separately approved scope and must respect the repository
boundaries above. Repository fixtures and examples never contain vendor payloads, user data,
credentials, or production resource identifiers.

## Product model

- **Observation:** canonical instrument, exact price, observation time, freshness, source, and
  licensing state. Missing or unusable data remains explicit.
- **Explanation:** an instrument and time linked to inspectable evidence. Emit
  `insufficient_evidence` when the evidence cannot support a claim.
- **Research monitoring:** user-selected instruments and conditions whose alerts and digests describe
  evidence and state changes without recommending transactions.
- **Replayable computation:** derived values identify their algorithm version and inputs. Corrections
  create immutable objects or revisions instead of erasing provenance.

## Experience

- **Today:** currency strength, important movers, volatility or regime changes, upcoming high-impact
  events, and concise sourced drivers.
- **FX Explorer:** sortable, filterable pair discovery across returns, trend, volatility, range,
  event risk, evidence availability, confidence, and freshness; users can save screens.
- **Pair Intelligence:** price and performance, trend and volatility regime, driver timeline,
  economic and central-bank context, permitted positioning or sentiment, meaningful cross-asset
  evidence, and alternative explanations.
- **Saved research:** private screens, watchlists, notes, alerts with cooldowns, and visible delivery
  state.

## Intended workflow

The approved product and architecture define this direction. Current contracts reserve only parts of
it, and the foundation does not yet implement it end to end:

1. Ingest the bounded FX universe through separate Dexera-owned price, event, news, and positioning
   adapters.
2. Validate and normalize untrusted data at the Worker boundary.
3. Preserve permitted raw evidence and immutable references.
4. Run returns, volatility, trend, range, event risk, rankings, evidence validation, and safety checks
   through `market-core`.
5. Assemble explanations with citations, freshness, uncertainty, and algorithm provenance.
6. Evaluate research conditions and deliver requested alerts or digests.
7. Reconcile delayed, corrected, or missing observations without rewriting history.

AI summarizes selected evidence only: it never creates ranking inputs, is never invoked by a page
view, and must cite valid persisted evidence. Missing, stale, conflicting, unlicensed, or
non-displayable evidence yields `insufficient_evidence` without a model call.

## Architecture ownership

- `apps/web`: static App Router client and Dexera UI; no server runtime or server-only secrets.
- `workers/app`: private `/api/*`, Cloudflare bindings, schedules, queues, orchestration, validation,
  and provider adapters.
- `crates/market-core`: portable deterministic computation without network, filesystem, database,
  async-runtime, or Cloudflare dependencies.
- `contracts`: source definitions for API, queue, and persisted boundaries; never edit
  `contracts/generated` directly.
- `migrations/d1`: append-only D1 evolution after production use.
- `fixtures`: deterministic, licensed-safe test data only.

In the intended beta topology, the static client and private same-origin Worker communicate through
versioned contracts. The Worker will use D1, R2, Queues, Durable Objects, Cache, and Cron and call
`market-core` through versioned inputs and outputs.

## Current state

The repository is a buildable, unconnected foundation containing a static fixture-backed UI, Worker
health API and scheduled queue envelope, Cloudflare environment shapes, versioned contracts, exact
Rust/WASM computation with parity coverage, initial D1 and R2 conventions, pinned toolchains, and
repository-wide gates. It has no live providers, user accounts, production resources, broker
integration, or implemented explanation, alert, digest, or reconciliation workflow.

## Product horizon

Current product workstreams are maintained in the linked Roadmap rather than duplicated here. Do not
assume a vendor, model, or field-level SLA before approval.

The current horizon is a useful private Forex beta with the complete discovery, investigation,
saving, monitoring, and alert loop. Broader FX coverage and deeper catalyst research follow only after
the initial wedge demonstrates trust, recurring use, and viable data economics. Other markets remain
later opportunities, each requiring its own evidence, timeliness, licensing, and user validation.

Beta acceptance requires reproducible rankings, visible freshness and failure states, zero rendered
explanations without valid provenance, and zero generated trade-recommendation language. Activation,
retention, usefulness, reliability, and cohort targets remain canonical in the linked beta metrics
page rather than being duplicated here.
