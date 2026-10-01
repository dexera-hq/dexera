# ADR 0002: Rust-owned API contract

Owner: Dexera maintainers | Reviewed: 2026-10-01

Status: accepted for the infrastructure API.

## Decision

Rust response models and utoipa annotations produce the OpenAPI document. Root generation
produces TypeScript types and runtime JSON Schema from that same document. The shared API
client validates received JSON with Ajv before returning typed values.

`pnpm contracts:check` generates in memory and compares all committed artifacts, without
rewriting the working tree. `pnpm contracts:generate` intentionally refreshes them. Review
generated changes with the Rust source. Do not manually maintain duplicate wire types.

Only health routes are specified. Future business endpoints must agree units, decimal
representation, UTC timestamps, ownership, pagination, error codes and versioning first.
Generated types do not replace authentication, authorization or semantic validation.

## Scope and compatibility

Schema synchronization is enforced today. Backward compatibility against a released API
baseline needs a dedicated diff check when a public API exists. JSON Schema extraction currently
uses the Rust component schemas; expand generator tests when introducing formats or unions.
