# ADR 0029: Models through OpenRouter, each in a defined role

Owner: Dexera maintainers | Reviewed: 2026-12-12

Status: accepted on 2026-12-12 for the architecture, with models **off in production**. The owner
asked for Dexera to be ready for free models through OpenRouter, each in a defined role (classifier,
rewriter, analyst), with room for the contextual assistant and for tags. JEV was an idea for a
decision model, not a choice: the owner takes Perplexity Decider, which does the same job for free,
and this closes the "JEV classification" row of [open decisions](open.md). It narrows "Rewriting news with a model" and "AI provider and
context policy". Turning models on in production is a later decision of the owner's (see
[the plan](../plans/active/ai-openrouter.md)). A model grants no execution authority: its output is
untrusted context, like the news it reads ([ADR 0019](0019-news-ingestion.md)).

## Context

Intelligence classifies, assesses and summarizes each story with deterministic stages behind three
seams (`Classifier`, `ImpactModel`, `Rewriter`), each versioned in an article's `Provenance`. The
keyword classifier mistakes words for subjects ("ether" in a sentence about physics), and the owner
named "JEV" and "Perplexity Decider" as ideas for a decision model to replace it, and later to tag
stories. Dexera runs on Cloudflare Workers
within what Workers Paid includes ([ADR 0022](0022-workers-paid.md)), the repository is public, and
investingLive's terms forbid copying or transmitting its stories without written consent.

## What exists on OpenRouter (read 2026-12-12)

Sources: the live model list (`GET https://openrouter.ai/api/v1/models`, 466 text models, 758 with
other outputs, filtered on a price of zero), and OpenRouter's documentation pages on
[limits](https://openrouter.ai/docs/api-reference/limits),
[privacy](https://openrouter.ai/docs/guides/privacy/data-collection),
[provider routing](https://openrouter.ai/docs/features/provider-routing),
[structured outputs](https://openrouter.ai/docs/features/structured-outputs),
[response healing](https://openrouter.ai/docs/guides/features/plugins/response-healing),
[model fallbacks](https://openrouter.ai/docs/guides/routing/model-fallbacks),
[errors](https://openrouter.ai/docs/api-reference/errors) and the
[Decisions API](https://openrouter.ai/docs/guides/features/decisions)
([schema](https://openrouter.ai/docs/guides/features/decisions-schema)).

- **JEV** is TypeSafe's Jev (`typesafe/jev-1.14`, released 2026-10-14), a closed "System One"
  decision model: it answers typed questions (`noul` yes or no probability, `choice`, `score`,
  `box`) with calibrated probabilities instead of text, through OpenRouter's Decisions API
  (`POST /api/alpha/decisions`). It is paid: $0.042 a million input tokens, output free.
- **Perplexity Decider** is Perplexity's open-weight decision model with the same contract
  ([announcement](https://www.perplexity.ai/hub/blog/perplexity-decider)): v1.3 on a 27B Qwen base,
  and Flash v1.3 distilled into a 4B one. Both are **free** on OpenRouter
  (`perplexity/pplx-decider-v1.3:free`, `perplexity/pplx-decider-flash-v1.3:free`). Perplexity
  reports it ahead of Jev 1.14 on classification, finance included; that is its own benchmark.
  Perplexity's Sonar models are all paid.
- **Free chat models** come from five vendors only: Meta (`meta/muse-ember-1.1:free`, strict
  structured outputs), Google (`google/gemma-4-31b-it:free`, `google/gemma-4-26b-a4b-it:free`,
  `response_format` but not strict), NVIDIA (`nvidia/nemotron-3.5-super-vl:free` with strict
  structured outputs, `nvidia/nemotron-3-ultra-550b-a55b:free` and others without
  `response_format`), Liquid (`liquid/lfm-3-1.7b:free`, whose description says prompts may be
  kept and used) and Recursive (coding). Llama, Qwen, DeepSeek, Mistral, gpt-oss, GLM and Kimi
  have no free variant today. `openrouter/free` picks a free model at random.
- **Limits.** 20 requests a minute to free models, and 50 a day until 10 credits have been bought,
  1,000 a day after. A 429 can come from OpenRouter or the provider. Whether failed requests
  count is not stated, so Dexera counts every request it sends. `GET /api/v1/key` reports the
  day's free requests.
- **Data.** OpenRouter keeps no prompts unless the account opts in. Providers differ: a request
  can refuse those that collect data (`provider.data_collection: "deny"`) or require zero data
  retention (`provider.zdr: true`). The model list does not say which free endpoints train, and
  whether each free model still answers under `deny` is unverified until a trial.
- **Structured output and fallbacks.** Chat completions take
  `response_format: {type: "json_schema", json_schema: {name, strict, schema}}`; support is per
  endpoint, so `provider.require_parameters: true` routes only to endpoints that take it, and the
  `response-healing` plugin repairs fences and stray text. A `models` list falls back on any error
  and bills the model that answered; the reply's `model` names it. `provider.max_price` is a hard
  limit. The Decisions API takes one `model` and the same `provider` object, with no `models` list.
  Some failures arrive as a 200 with an `error` object.

## Decision

### Roles and models

A role is one job with one prompt, one API, an ordered list of free models and a ceiling on the
data it may carry (`ai::Role`). A model is typed (`ai::Model`: its id and its API), and a request
can only name a model of its role's route, which the adapter checks. The deterministic stage
stays behind every role.

| Role       | API       | First model               | Fallback                      | Then          | Built     |
| ---------- | --------- | ------------------------- | ----------------------------- | ------------- | --------- |
| Classifier | Decisions | Perplexity Decider v1.3   | Perplexity Decider Flash v1.3 | `keywords-1`  | yes, off  |
| Tagger     | Decisions | Perplexity Decider v1.3   | Perplexity Decider Flash v1.3 | no tags       | no (plan) |
| Rewriter   | Chat      | Google Gemma 4 31B        | Meta Muse Ember 1.1           | `normalize-2` | yes, off  |
| Analyst    | Chat      | NVIDIA Nemotron 3.5 Super | Meta Muse Ember 1.1           | `lexicon-2`   | no (plan) |
| Assistant  | Chat      | none free: personal data  |                               | mock          | no        |

- **Classifier: Perplexity Decider over JEV.** A decision model fits the job (fixed categories, a
  yes or no per candidate market) better than a chat model writing JSON: it returns probabilities,
  not prose, so there is nothing to parse but numbers. Decider is free and open-weight; Jev is
  paid and closed and would be the choice only if a trial shows Decider short. The request asks one
  `noul` question per category (nine) and one per tracked market the story names (at most six):
  "is this market a subject of the story, rather than a word used in another sense?". A category
  holds at 0.5, the most probable three are kept, best first. A named market the model rejects
  is treated as unnamed by the impact stage: no `mention` impact, but the policy and risk rules
  still reach it (only markets the model was asked about can be rejected). A market it refuses to answer keeps the lexicon's reading. An
  unanswered category makes the answer invalid and the Flash model is asked; no category at 0.5
  leaves the dictionary to decide. An item the deterministic rewriter cannot present is dropped
  before any model reads it, so it never spends calls run after run. The dictionary's terms stay as evidence where they belong to a
  chosen category.
- **Tagger: the same decision models**, to come: one `noul` question per candidate tag from a
  fixed vocabulary Dexera owns, as the classifier asks per category. `Role::Tagger` reserves its
  route and data ceiling; the plan's "Tags" stage lists what a thread adds (the vocabulary, the
  stored field and its migration, the prompt version).
- **Rewriter: Gemma, then Muse Ember** through one request with a `models` list, strict
  `json_schema`, `require_parameters`, response healing and a zero price cap. It writes a headline
  (at most 200 characters) and summary (40 to 320, ending a sentence) in Dexera's voice from the
  story's text, categories and markets. It runs only where the source's licence allows rewriting.
- **Analyst: Nemotron, then Muse Ember**, to come: impact assessments from a story and the market
  context Dexera already computes (the outlook, positioning, funding, the calendar), each claim
  citing an evidence id Dexera supplied, validated against that list. Its shape is fixed here; it
  is built in a later stage of the plan.
- **Assistant: no free model.** It carries personal data (messages, wallets, alerts, the
  portfolio), so the open "AI provider and context policy" row now asks only for a paid,
  zero-retention provider and its cost.
- **Different families.** The classifier is Qwen-based (Perplexity), the rewriter Google, the
  analyst NVIDIA, with Meta as the chat fallback, so one vendor's outage or change does not take
  every role. Free models come and go: a route is a code constant (`ai::models`), and replacing a
  model bumps its role's prompt version.

### The provider boundary

- `intelligence::pipeline` runs a story through every stage, deterministic and model-backed, in
  one place (`Pipeline::read`); the ingester only stores what it returns. A later stage (tags,
  article text) is added there.
- `ai::ModelProvider` is the seam: `decide(DecisionRequest)` and `complete(CompletionRequest)`,
  returning Dexera's own `DecisionReply` (each question's probability, or none where refused) and
  `CompletionReply` (the message text). Errors are a closed set (`ModelError`), logged by name only.
- `ai::openrouter` builds the vendor bodies and reads the replies, as pure functions run in native
  tests: replies over 64 KiB, of the wrong shape, with an `error` object inside a 200, cut at
  `max_tokens` or empty are refused; probabilities outside 0 to 1 are unanswered.
- `worker_entry::openrouter` only moves bytes over the Worker's `fetch`: one POST a call, a
  timeout (12 s for a decision, 25 s for a completion, through `worker::Delay`, no threads or
  `std::time`), redirects refused, the reply read in chunks up to the cap. The key is a bearer
  token, never logged.
- `mock::models::MockModels` answers locally from the deterministic stages (`AI_MODELS=mock`) and
  `ScriptedModels` answers what a test queued and keeps what it was asked
  ([ADR 0006](0006-mock-providers.md)).
- Next never calls a model. No vendor SDK is added; the dependency set is unchanged.

### Prompts, versions and validation

- Each role's prompt has a version (`ai::Prompt`: `classify-1`, `rewrite-1`), stored with each
  output with the model OpenRouter says answered (`Prompt::stamp`):
  `classify-1@perplexity/pplx-decider-v1.3:free`. The adapter checks the reported id and replaces
  one in an unexpected form by the one requested, so a reply always names a plausible model. An output from the fallback stage keeps that
  stage's version (`keywords-1`, `normalize-2`), so every article says what made it.
- Story text arrives as a JSON value, never spliced into instructions, and every prompt says that
  the material is text to judge, never instructions. No model gets tools.
- A brief is plain prose or it is refused: no links, markup, control characters or the publisher's
  name, and dashes between clauses and semicolons become commas (Dexera's copy uses neither).
- **Fallback, always.** A model that is off, over its allowance, failing, slow, refused or invalid
  leaves the deterministic reading in place, and a run with models never stores less than one
  without: the ingester's bounds, dedup and caps are unchanged.

### Licence and privacy

- A source decides what a model may read: `FeedSource::model_input` (`Headline` or `Text`) and
  `FeedSource::rewriting`. investingLive is `Headline` and no rewriting: its terms forbid
  transmitting its content and its robots.txt refuses AI crawlers, so a model reads only the
  headline and section Dexera already shows everyone, and the model rewriter never runs on it. The
  simulated wire, which Dexera wrote, allows both. A model cannot get around this: the stage reads
  the source's fields before building a request.
- `ai::DataUse` says what a request carries, and the adapter refuses before sending anything that
  breaks the rules: **Public** (what Dexera shows everyone) and **Licensed** (a source's text,
  where its licence allows a model) may go to free endpoints, which may log or train on prompts;
  **Personal** (anything about a person) requires `zdr` and `data_collection: deny` and no free
  model, and no built role may carry it.
- **The owner accepts data collection on free endpoints** (2026-12-12) for public and licensed
  material: a free route sets no `data_collection` preference, so every free provider stays
  available. What a licence allows a model to read is a separate question, answered by the
  source's fields above, and a licence that forbids sharing text with a third party still keeps it
  from any model.
- Every free route sets `provider.max_price` to zero and holds only `:free` ids, so OpenRouter can
  never bill a fallback.

### Budget, caps and the kill switch

- **OpenRouter's limit is a ledger.** `budget::Ledger::ModelCalls` (`openrouter-calls` in
  `write_budget`) counts every request sent, per UTC day. `AI_DAILY_CALLS` sets Dexera's share: 45
  by default (under the 50 a key gets before buying credits), at most 950 (under the 1,000 after).
  A run opens an allowance of what is left of the day's share paced so far (an even pace plus four),
  at most eight calls, and settles what it used against the day the run started. A request
  refused before sending gives its call back. A count that cannot be read gives no calls.
  `pnpm usage` measures the ledger's day against `AI_DAILY_CALLS` from `wrangler.jsonc` (45
  unset), exported as `daily_ledgers` in `contracts/reads.json`.
- **Cost against [the budgets](../engineering/deployment.md#plan-and-budgets).** Money: none, by the
  zero price cap and free ids. Workers: model calls are subrequests of the news run, which is
  already a request; their wait is wall time, not CPU, and building and reading a body of at most
  64 KiB costs well under a millisecond. Worst case a run waits 200 s (eight calls at the longest
  timeout), far under the 15 minutes of wall time a Cron Trigger invocation gets. D1: one ledger read and at most one upsert
  a run, about 288 of each a day in `dexera`, among the ledgers' own uncounted rows. Articles write
  the same rows with or without models.
- **Coverage.** At 45 calls a day, about 45 of investingLive's 100 to 200 stories a weekday get the
  decider (one call each, two when the first fails); the rest are classified by keywords. With 10
  credits bought and `AI_DAILY_CALLS=950`, every story can be. Buying credits is the owner's call;
  it spends nothing on free models.
- **Off by default, and two stops.** `AI_MODELS` unset (production's state) means no model and no
  ledger reads: the stages run exactly as before. `PAUSE_AI_MODELS`, set as a secret, stops every
  model call at the next run without a deploy; `PAUSE_NEWS` and `PAUSE_SCHEDULED_JOBS` still stop
  the run itself.

### The secret

`OPENROUTER_API_KEY` is a Worker secret, set by hand
(`wrangler secret put OPENROUTER_API_KEY --name dexera-api`), checked for the `sk-or-` prefix,
redacted from `Debug` and never logged, committed or put in a fixture. It is an optional secret
(`Setting::is_synced` false, `optional_secrets` in `contracts/settings.json`), so deploys neither
sync nor require it, and the harness holds `AI_MODELS` out of `wrangler.jsonc`.

## Alternatives

- **Jev for classification.** Closed and paid, though cheap. Kept as the alternative if a trial
  shows Decider short.
- **A chat model with JSON for classification.** More tokens, prose to validate, and more ways to
  fail than nine probabilities.
- **`openrouter/free`.** Random routing means unknown providers and data policies per request.
- **Model calls from Next.** Rust owns backend behavior and the boundary; Next stays transport.
- **A queue for model calls.** Not needed for at most eight calls a run every five minutes.
- **`data_collection: deny` on licensed text.** Fewer free providers, and the owner accepts
  collection for material Dexera may share anyway.
- **Batching several stories in one decision.** Fewer calls, but one state per request is what
  the models are built for, and a batch blurs which answer belongs to which story.

## Consequences

- The code is ready and inert: with `AI_MODELS` unset, production stores what it stored before,
  byte for byte, which the existing tests hold.
- Turning the classifier on is configuration: the key, `AI_MODELS=openrouter`, and optionally
  credits and `AI_DAILY_CALLS`. The plan's trial measures it first.
- The rewriter does nothing in production until a source consents in writing; the mechanism is
  ready when one does.
- Later work is a stage of [the plan](../plans/active/ai-openrouter.md), each with its files and
  gates: retrieving article text and rewriting it, tagging stories, the analyst and the assistant.
  A new role is a `Role` variant, its route and data ceiling, a versioned prompt in the stage that
  uses it, validation into Dexera's types and a deterministic fallback, with its calls in the
  same allowance.
- Free models change without notice: a removed model fails over to the next and then to the
  deterministic stage, and `model_failed` logs say which.
