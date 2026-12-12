# Models through OpenRouter

Owner: Dexera maintainers | Reviewed: 2026-12-12

## Objective

Make Intelligence ready for free models through OpenRouter, each in a defined role
([ADR 0029](../../decisions/0029-ai-through-openrouter.md)): a classifier (categories and the
markets a story concerns), a rewriter (Dexera's own headline and summary, where a licence allows)
and an analyst (impact assessments citing evidence), with room for the contextual assistant.
Production behaves exactly as today until the owner turns models on.

Out of scope: any paid model, model calls from Next, anything that reads a model's output to
trade, sign or set risk, and the assistant's personal data.

## Acceptance criteria

1. With `AI_MODELS` unset every stage is deterministic and stored articles are unchanged (stage 1).
2. With models on, each output is stored with its prompt version and the model that answered, and
   a failing, slow, invalid or over-allowance model leaves the deterministic reading (stage 1).
3. A source without consent never lends its text to a model and is never rewritten by one (stage 1).
4. Model calls stay within `AI_DAILY_CALLS`, paced over the day, and `PAUSE_AI_MODELS` stops them
   without a deploy (stage 1).
5. A trial with the owner's key shows the classifier's agreement, latency and data policy on real
   stories, and the owner decides whether to turn it on (stage 2).
6. The analyst's assessments cite only evidence Dexera supplied, validated, and fall back to
   `lexicon-2` (stage 3).

## Stages

### Stage 1: the client, the adapter and the model-backed stages, off (done in this change)

- `apps/api/src/ai/`: roles and routes (`Role`, `models`), the provider seam (`ModelProvider`,
  `DecisionRequest`, `CompletionRequest`), the data rule (`DataUse`), the kill switch
  (`PAUSE_MODELS`), the call allowance and its ledger (`allowance`, `budget::Ledger::ModelCalls`),
  and OpenRouter's bodies and replies (`openrouter`).
- `apps/api/src/worker_entry/openrouter.rs`: the Worker's adapter over `fetch`.
- `apps/api/src/intelligence/model.rs`: `ModelStages`, the decision-model classifier (categories,
  and a check of each named market) and the chat-model rewriter, each falling back to its
  deterministic stage. `FeedSource::model_input` and `rewriting` bound what a model reads.
- `apps/api/src/mock/models.rs`: `MockModels` for `AI_MODELS=mock` locally, `ScriptedModels` for
  tests.
- Config: `AI_MODELS` (unset, `openrouter`, `mock` locally), `AI_DAILY_CALLS` (1 to 950, 45 by
  default) and the optional secret `OPENROUTER_API_KEY`, which deploys neither sync nor require.
- Tests: `ai::*` and `intelligence::model` unit tests (bodies, replies, refusals, pacing,
  validation), `tests/models.rs` through the ingester (headline only without consent, market
  rejection, fallback order, invalid answers, no allowance, rewriting with consent and an invalid
  brief), config tests and the deploy harness.

### Stage 2: a trial with the owner's key, then the decision to turn on

- The owner creates a key (and decides whether to buy 10 credits). Locally, with the key in
  `apps/api/.dev.vars`, run `AI_MODELS=openrouter` over a day of investingLive stories.
- Measure: agreement with `keywords-1` per category and the markets rejected (read by hand), each
  model's latency and failure rate, and whether each free model answers under
  `data_collection: deny`. Record the reading here.
- Then, if the owner decides: `wrangler secret put OPENROUTER_API_KEY`, `AI_MODELS=openrouter` in
  `wrangler.jsonc` (and the harness check that holds it out updated), `AI_DAILY_CALLS` to match the
  credits. Read `model_answered`, `model_failed` and `model_invalid` in Workers Logs and the
  `openrouter-calls` ledger with `pnpm usage` the first days.

### Stage 3: the analyst

- An `ImpactModel` that asks Nemotron (then Muse Ember) for impact assessments from a story and the
  context Dexera computes: the market's outlook and factors, positioning, funding and upcoming
  calendar events, each passed with an evidence id.
- Validation: instruments from `TRACKED` only, directions and horizons from Dexera's enums,
  confidence capped as the lexicon's is, every claim citing a supplied evidence id, at most
  `MAX_IMPACTS`. Invalid, failing or over-allowance falls back to `lexicon-2`.
- Its calls count in the same allowance; measure coverage against the classifier's.
- Never a trading signal: nothing reads it to place, size or allow an order.

### Stage 4: the rewriter on, when a source consents

- Needs a source's written consent to rewrite its text (ADR 0019), recorded on its `FeedSource`
  (`rewriting: true`, `model_input: Text`) in the same change.

### Later: the assistant

- Needs the "AI provider and context policy" decision: a paid, zero-retention provider for
  personal data, its cost, and a separate ADR. `DataUse::Personal` already refuses free models.

## Decisions and reasons

- Perplexity Decider over JEV: free and open-weight, same contract; Jev is paid and closed.
- One story a decision, not a batch: the models judge one state; a batch blurs answers.
- The ledger counts requests sent, not answers: OpenRouter does not say whether failures count.
- `OPENROUTER_API_KEY` is optional so a deploy without it still works.

## Validation

Run on 2026-12-12 in this worktree:

- `cargo fmt`, `cargo clippy --all-targets` and `cargo clippy --target wasm32-unknown-unknown` in
  `apps/api`: clean.
- `cargo test` in `apps/api`: every suite passes, including 13 `ai::` and 7 `intelligence::model`
  unit tests and the 6 tests of `tests/models.rs`.
- `pnpm contracts:generate`: `contracts/settings.json` gains `AI_MODELS`, `AI_DAILY_CALLS` and
  `optional_secrets`; `contracts/reads.json` gains the `openrouter-calls` ledger.
- `node --test tests/harness/deploy.test.mjs`: passes with the new checks.
- No real OpenRouter call was made: the trial is stage 2.

## Risks and follow-ups

- Free models and their limits change without notice; the fallback order and the deterministic
  stage absorb it, and `model_failed` shows it.
- Whether free endpoints answer under `data_collection: deny` is unverified; the classifier on
  investingLive sends only public headlines and does not need it.
- A day's count that cannot be added is lost (logged `model_allowance_unrecorded`); OpenRouter's
  own limit and the fallback absorb a short count.
