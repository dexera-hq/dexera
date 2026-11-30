# ADR 0002: Rust-owned API contract

Owner: Dexera maintainers | Reviewed: 2026-11-27

Status: accepted for the infrastructure API.

## Decision

Rust response models and utoipa annotations produce the OpenAPI document. Root generation
produces TypeScript types and runtime JSON Schema from that same document. The shared API
client validates received JSON with Ajv before returning typed values.

`pnpm contracts:check` generates in memory and compares all committed artifacts, without
rewriting the working tree. `pnpm contracts:generate` intentionally refreshes them. Review
generated changes with the Rust source. Do not manually maintain duplicate wire types.

Future business endpoints must agree units, decimal representation, UTC timestamps,
ownership, pagination, error codes and versioning first. Generated types do not replace
authentication, authorization or semantic validation.

## Constants and routes (2026-10-09)

Facts that clients need beyond shapes are exported from Rust rather than restated. The
document's `x-dexera` extension carries the limits clients respect before sending and the error
responses the web application answers with itself; every enum is a named schema, and
generation emits a TypeScript type for every schema plus `API_ENUMS`, `API_LIMITS` and
`API_ERRORS` (`generated/contract.ts`). Configuration names, the D1 binding, the local
development settings and the secrets' validation rules are exported as
`contracts/settings.json`, which the dev runner and deploy script read. What streams and the
ingester read of D1 is exported as `contracts/reads.json`, which the harness prices. Each route is declared
once, on its handler's `utoipa::path`, and listed once in `api!`, which builds both the router
and (through utoipa-axum) the document, so a path cannot be served without being specified or
the reverse. The router reads only each handler's path and methods, so the Worker never builds
the document. Where
utoipa accepts only literal limits (`maxItems`, `maximum`), a Rust test holds the document to
the constants.

## Type generation without the compiler API (2026-11-27)

TypeScript 7 drops the JavaScript compiler API that openapi-typescript builds its output with.
`scripts/openapi-types.mjs` now prints `generated/openapi.ts` as text, in the same `paths`,
`components` and `operations` shape; on adoption its output matched openapi-typescript 7.13
byte for byte. It covers what utoipa emits for this document (objects, arrays, enums, nullable
types, `oneOf`/`allOf`, discriminators, defaults, parameters, bodies and responses) and refuses
any other keyword with an error, so a new construct needs generator support and a test in
`tests/harness/openapi-types.test.mjs` rather than producing an unchecked type.

## Scope and compatibility

Schema synchronization is enforced today. Backward compatibility against a released API
baseline needs a dedicated diff check when a public API exists. JSON Schema extraction currently
uses the Rust component schemas; expand generator tests when introducing formats or unions.
