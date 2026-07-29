# market-core

`market-core` is a portable pure-computation boundary. It uses scaled integers at its public
market-arithmetic boundary, Serde for deterministic fixtures, and `wasm-bindgen` for the Worker-facing
WASM export. It deliberately has no runtime, filesystem, network, database, or Cloudflare dependency.

Run native tests with `cargo test -p market-core` and executable WASM parity tests with
`wasm-pack test --node crates/market-core` from the repository root.
