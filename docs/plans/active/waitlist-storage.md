# Waitlist storage

Owner: Dexera maintainers | Reviewed: 2026-12-04

## Objective

The landing form at `/` validates an address and stores nothing
([tech debt](../tech-debt.md), "Waitlist storage"). Store each sign-up in D1 so the owner can
invite people later, and tell the person truthfully what happened.

Out of scope: sending a confirmation email, an admin screen or export of the list, invitations,
legal pages (their own tech debt row), and any change to the landing page's layout or video.

## Context

- The form: `apps/web/src/features/waitlist/waitlist-form.tsx`, mounted by `app/page.tsx`.
- The closest finished example of a store with its migration and routes:
  [account watchlists](../completed/watchlists.md).
- Rate limits: [ADR 0016](../../decisions/0016-rate-limits.md); the route has no session, so it
  is counted per network.
- The landing page shipped without storage on purpose:
  [Cloudflare, landing page and sign in](../completed/cloudflare-landing-auth.md).

## Open questions for the product owner

These block the form's wording, not the API. The steps below use the proposed answer until the
owner decides.

| Question                          | Proposed                                                               |
| --------------------------------- | ---------------------------------------------------------------------- |
| Consent copy under the field      | One sentence: what is stored and why; no pre-ticked box                |
| An address that is already listed | Same answer as a new one, so the form never reveals who is on the list |
| Confirmation email                | None in this change                                                    |
| How long a sign-up is kept        | Until invited or removed on request; state it in the consent copy      |

## Acceptance criteria

- [x] `POST /v1/waitlist` in the Rust contract, with generated TS types and validators.
- [x] A valid address is stored once, lowercased as `EmailAddress` parses it, with the time.
- [x] A repeated address answers exactly as a new one and writes no second row.
- [x] An invalid address is refused with the shared invalid-request error.
- [x] The route names a rate limit class in `api!`, and sign-ups have an exact limit per network,
      counted in the statement that inserts.
- [x] No address appears in a log line, an event name or a fixture.
- [x] `POST /api/waitlist` in Next checks origin, body size and shape, then forwards.
- [x] The form shows pending, success, outage and rate-limited states, keeps what was typed and
      says when it works again.
- [x] Desktop and phone browser tests cover success, a repeat, an outage and the limit.
- [x] Route tables in the frontend and backend guides, security, quality and tech debt updated.

## Steps

1. Migration `apps/api/migrations/0013_waitlist.sql`: the list (the address as primary key and
   the created time) and the counted requests (the keyed client digest and the time).
2. Rust module `waitlist`: request and response types, a `WaitlistStore` port with memory and D1
   adapters, the handler, its row in `limits/table.rs` and its entry in `api!`.
3. Rust integration tests in `apps/api/tests/`.
4. `pnpm contracts:generate`; review the generated diff.
5. Next route handler `app/api/waitlist/route.ts`, its path and types in `lib/web-api.ts`.
6. The form's states and the consent copy.
7. Browser tests in `tests/e2e/landing.spec.ts`.
8. Docs, then `pnpm verify`.

## Decisions

- The address is stored in clear, unlike codes and tokens, because it must be read again to
  invite the person.
- No new D1 database and no ledger: the writer is a person, not a job. A request writes at most
  two rows and one index entry, and a network is held to 30 a day, against a budget of 45 million
  rows a cycle ([budgets](../../engineering/deployment.md#plan-and-budgets)).
- The limit counts requests in `waitlist_attempts`, not rows of the list. Counting only new
  addresses let a caller read from the allowance left whether an address was listed (review of
  PR #261). The list keeps no network digest, and the daily cleanup deletes old requests.
- The migration is `0013_waitlist.sql`: `main` reached `0012` while this was in progress.

## Validation

Run on 2026-12-12.

- `cargo test --test waitlist`: 5 passed.
- `pnpm test:client`: passed, including `waitlist.test.ts`.
- `pnpm check`: passed (format, architecture, docs, typecheck, contracts, clippy with the wasm
  target, Rust and web tests).
- `pnpm build`: passed.
- `pnpm smoke`: the six landing tests pass on desktop and phone (a new address, a repeat, an
  outage and the limit), against local D1 with migration `0013` applied.
- Local `pnpm smoke` also had 7 failures, all password tests in `auth.spec.ts` and
  `settings.spec.ts`, where the web answered 503 to the API's 401. This change does not touch
  auth, and CI passed the whole suite on PR #261, so they belong to the local machine. Their
  cause was not found.

## Remaining risks

- The list holds personal data before a privacy page exists; the consent copy carries that
  until the legal pages land.
- Nothing reads the list yet: exporting or inviting needs an operator command or a later change.
