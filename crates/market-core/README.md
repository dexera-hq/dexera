# market-core

`market-core` is a portable pure-computation boundary. It uses scaled integers at its public
market-arithmetic boundary, Serde for deterministic fixtures, and `wasm-bindgen` for the Worker-facing
WASM export. It deliberately has no runtime, filesystem, network, database, or Cloudflare dependency.

Its first derived metric is multi-timeframe FX returns. `compute_returns` is a pure function of a
versioned request: it takes scaled-integer observations plus the source state and freshness
threshold the caller declares, and answers with either a return or an explicit reason there is
none — a closed market, a missing bar, a stale or too-short window, an implausible price. A missing
return is never published as zero, and the response carries every input needed to replay it.

Market policy stays outside the crate. Freshness thresholds and plausible price bounds arrive as
request fields from the layer that owns the instrument catalog, so the arithmetic here remains
portable.

Golden cases live in `fixtures/replay/`, validated against `contracts/json-schema/v1/` and
independently recomputed by `scripts/lib/fx-returns-replay.mjs` so a fixture cannot silently become
a snapshot of whatever the crate currently does.

Run native tests with `cargo test -p market-core` and executable WASM parity tests with
`wasm-pack test --node crates/market-core` from the repository root.
