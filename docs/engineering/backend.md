# Backend and contracts

Owner: Dexera maintainers | Reviewed: 2026-10-09

`apps/api` is a Rust crate compiled to WebAssembly and deployed as the private `dexera-api`
Cloudflare Worker ([ADR 0003](../decisions/0003-cloudflare-hosting.md)). One axum router serves
both the Worker entry (`src/worker_entry.rs`, wasm only) and native tests. Storage
(`AuthStore`), email (`Mailer`) and time (`Clock`) are traits: D1, Resend and `Date.now()` in
the Worker; memory, a recording mailer and a fixed clock in tests.

Values are typed where they enter. `auth::credentials` holds `EmailAddress`, `EmailCode` and
`SessionToken` (parsed once; codes and tokens redact their `Debug` output) and the digests that
represent them at rest. `store` holds record ids (`CodeId`, `AccountId`) and records;
`clock::Timestamp` is Unix milliseconds with `Duration` arithmetic; auth limits are `Duration`
constants in `auth`. `config::Config` reads every `Setting` through one function, so the Worker
entry only supplies the lookup and the parsing is tested natively.

| Route                       | Meaning                                                    |
| --------------------------- | ---------------------------------------------------------- |
| `GET /healthz`              | Liveness only                                              |
| `GET /readyz`               | Configuration is valid and D1 answers a query (503 if not) |
| `POST /v1/auth/email-codes` | Emails a six digit code (202), rate limited (429)          |
| `POST /v1/auth/session`     | Verifies a code and returns a session token (201)          |
| `GET /v1/auth/session`      | Returns the account for a bearer token                     |
| `DELETE /v1/auth/session`   | Revokes a session (204)                                    |

Errors share one shape: `{ "error": { "code", "message", "retry_after_seconds"? } }`; messages
are safe to show to people. Auth rules are in [ADR 0005](../decisions/0005-email-code-auth.md).
The API trusts `x-dexera-client` (the visitor IP) because only the web Worker can reach it.

## Configuration

| Name                 | Kind   | Notes                                                              |
| -------------------- | ------ | ------------------------------------------------------------------ |
| `DB`                 | D1     | Database `dexera`; migrations in `apps/api/migrations`             |
| `AUTH_SECRET`        | Secret | At least 32 bytes; keys code and client digests                    |
| `EMAIL_DELIVERY`     | Var    | `resend` in production; `log` only with `DEXERA_ENVIRONMENT=local` |
| `RESEND_API_KEY`     | Secret | Required for `resend`                                              |
| `EMAIL_FROM`         | Var    | `Dexera <auth@send.usedexera.com>`                                 |
| `DEXERA_ENVIRONMENT` | Var    | `production` or `local`                                            |

Missing or invalid configuration does not crash the Worker: liveness still answers, while auth
routes and readiness return 503 and the log names the missing setting, never its value.

Requests receive a UUID request ID; valid canonical incoming UUIDs are propagated. JSON logs
contain matched route patterns and event names, not raw paths, queries, headers, bodies,
addresses, codes or tokens. The local `log` mailer is the exception by design: it prints codes
so development and smoke tests can sign in without email.

## Schema changes

Add a numbered SQL file to `apps/api/migrations`; never edit an applied one. The runner applies
migrations to the local D1 on each start, and deployment applies them remotely before the new
Worker goes live, so a migration must work with the previous Worker version still running.

## Contract loop

1. Update the Rust model and utoipa annotation together. Constrained values (`EmailAddress`,
   `EmailCode`, `SessionToken`, `Timestamp`) implement `ToSchema` by hand so their schema reads
   the same constants their parser enforces.
2. Run `pnpm contracts:generate`.
3. Review `contracts/openapi.json`, `generated/openapi.ts` and `generated/validators.js`.
4. Add contract/behavior tests, then run `pnpm check`.

`packages/api-client` validates responses before returning typed data and exports guards for
request bodies and session tokens. Every component schema gets a validator; they are compiled to
standalone code at generation time because Workers forbid runtime code generation. CI
regenerates in memory and detects drift.

Future monetary values need explicit decimal units and rounding; UTC time, calculation versions,
dataset references and idempotency must be decided before implementing financial behavior.
