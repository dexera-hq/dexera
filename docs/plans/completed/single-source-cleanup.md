# Single source of truth cleanup

Owner: Dexera maintainers | Reviewed: 2026-10-09

## Objective

From the owner's request on 2026-10-09: review the whole codebase and refactor wherever a fact
is written twice, a value is untyped, or hygiene is uneven, for the long term. Behavior stays
the same; the wire contract changes shape only where enums and the error body became named
schemas.

Out of scope: vendored registry source (`components/arc`, `rare`, `bloub`, `ai-elements`),
which stays as upstream ships it (see [UI sources](../../../apps/web/UI-SOURCES.md)), and the
browser smoke tests' literal URLs, which test the public routes from outside.

## What changed

- Rust routes are declared once. The `api!` list in `lib.rs` names each handler, whose
  `utoipa::path` holds its path and methods; it expands to the runtime router, built from
  those alone, and to the document, built through utoipa-axum. The hand-kept schema list is
  gone, since schemas are collected from the routes, and a test checks that the router serves
  exactly the documented operations. The Worker caches its router per isolate and never builds
  the document.
- Every enum and the error body are named schemas. `schema::named_schema!` builds the schemas
  of `EmailAddress`, `EmailCode`, `SessionToken`, `Timestamp`, `InstrumentId` (its pattern from
  `PART_LEN`) and `Interval` (one spelling per interval) from the constants that parse them.
  `Interval::ALL`, `Setting::ALL` and `AssistantAttachment::ALL` derive strum's `VariantArray`,
  so a new variant reaches the contract and the manifest without being listed by hand.
  `InstrumentId` and `Timestamp` deserialize themselves, so query and body structs hold
  validated types. `MarketEvent::Update` reuses `MarketUpdate`.
- The document's `x-dexera` extension exports the limits clients respect and the error
  responses the web app reproduces (`ApiError::shared`); `ServiceUnavailable` became
  `AuthUnavailable`. Generation writes `generated/contract.ts`: a type per schema, `API_ENUMS`,
  `API_LIMITS` and `API_ERRORS`. Client query types come from the contract's operations, and
  documented statuses are checked against it.
- Configuration errors are typed (`ConfigError`) and messages are built from setting names and
  constants. `config::Providers` holds the provider rules, `LOCAL_SETTINGS` the local setup,
  and `config::manifest` is exported as `contracts/settings.json`; `scripts/dev.mjs`,
  `scripts/deploy.mjs` and `scripts/cloudflare.mjs` read names, the D1 binding, local values
  and secret rules from it. A harness test holds `wrangler.jsonc` to the variable names.
- Mocks: assets carry name and volatility once, instrument ids are derived
  (`InstrumentId::of`), quote and venue are shared constants, and the assistant's citation ids
  are named constants used in both the text and the citations.
- Web: page paths in `lib/routes.ts`; browser requests in `lib/web-client.ts` (replacing three
  fetch wrappers and two copies of the unreachable message); route handlers on `apiRoute`,
  `withJson`, `withSession` and `resultResponse`; limits and error wording from the contract;
  `displayName` for account names; one query encoder (`queryParams`) and a default timeout on
  every request but streams, in the API client and `web-client.ts` alike; the reply model and
  an exhaustive event reducer in `features/terminal/reply.ts`; the logo list in `market-logos.ts` with a test against the files.

## Review fixes

A review of the uncommitted change found nine issues, all fixed:

- Passing the visitor's abort signal to the API client replaced its 10 s timeout; the client
  now combines the two (`withTimeout`), and streams opt out.
- `Interval::ALL` and `Setting::ALL` were hand-kept lists nothing held to the variants; they
  now derive them (`strum::VariantArray`), as does `AssistantAttachment::ALL`.
- The router built the whole document on each cold start; see `api!` above.
- `apiRoute` logged a 503 outage when the visitor left mid-request; it no longer logs then.
- The frontend guide said every route uses `apiRoute`; it now names `/api/health`.
- The web client restated the API client's query encoding and two copies of a 15 s timeout;
  both are shared now.
- The mock looked up a series by building and parsing every profile's id; `InstrumentId::is`
  compares without allocating.

## Validation

| Command                       | Result                                                            |
| ----------------------------- | ----------------------------------------------------------------- |
| `pnpm check` (before changes) | Passed: the baseline                                              |
| `pnpm contracts:generate`     | Reviewed diff: named enum and error schemas, `x-dexera`, settings |
| `pnpm verify`                 | Passed: check, build and 32 smoke tests on desktop and phone      |
| `pnpm check:bundles`          | Passed: both Cloudflare bundles build with `--dry-run`            |
| After the review fixes        | `pnpm verify` (32 smoke tests), `check:bundles`, `pnpm check`     |

New tests cover typed configuration errors, the local settings and manifest, interval
round trips, derived and distinct instrument ids, the candle limits in the contract, the
documented request id header, the router serving exactly the documented operations, the
request timeout surviving a caller's signal, the assistant reply reducer, the logo files and
`isWithin`. The review fixes also shrank the API Worker's wasm from 1,384,815 to 1,137,127
bytes, since it no longer contains the document builder.

## Remaining limitations

- Next's event stream headers restate the Rust API's SSE headers; the body passes through.
- The body limit on auth routes in the web app is now the API's 4 KiB default instead of 2 KiB.
- Utoipa accepts only literal `maxItems` and `maximum`; tests hold them to the constants.
