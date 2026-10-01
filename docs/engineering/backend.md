# Backend and contracts

Owner: Dexera maintainers | Reviewed: 2026-10-01

`apps/api` is the initial Axum/Tokio service. Configuration validates `DEXERA_API_HOST` and
`DEXERA_API_PORT`; the local runner forces loopback and supplies an isolated port.
The direct binary defaults to `127.0.0.1:4000`.

| Route          | Meaning                                  |
| -------------- | ---------------------------------------- |
| `GET /healthz` | Process liveness                         |
| `GET /readyz`  | Current dependency-free router readiness |

Both return `{ "status": "ok", "service": "dexera-api" }`. There is no database or provider
check yet. Add readiness dependencies when there are actual required services, including
failure tests; do not infer broader health from these endpoints.

Requests receive a UUID request ID. Valid canonical incoming UUIDs can be propagated;
arbitrary incoming values are replaced. Routine JSON logs contain safe structured fields and
matched route patterns, not raw paths, query strings, headers, request bodies or portfolio data.
SIGINT/SIGTERM initiates graceful shutdown.

## Contract loop

1. Update the Rust response model and utoipa route annotation together.
2. Run `pnpm contracts:generate`.
3. Review `contracts/openapi.json` and generated client types/schema.
4. Add contract/behavior tests, then run `pnpm check`.

`packages/api-client` validates responses before returning typed data. CI regenerates in memory
and detects drift. Domain models should stay independent of transport and provider shapes.
No business schemas, persistence adapter or worker loop exists in this foundation.

Future monetary values need explicit decimal units and rounding; UTC time, calculation versions,
dataset references and idempotency must be decided before implementing financial behavior.
