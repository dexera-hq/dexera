# Skullet, built from source

Owner: Dexera maintainers | Reviewed: 2026-11-29

[Skullet](https://github.com/lochie/skullet) (MIT) at the unreleased commit
`8b17ed7dab74ab1ca388d61c2f146da8f2a4b4cb`, whose `remember` option the published 0.0.3 lacks.
[ADR 0013](../../docs/decisions/0013-skullet-loading.md) says why and when to replace it.

The code is upstream's own build, unchanged: only the core and React entries, as ES modules. The
manifest is ours. `SHA256SUMS` is checked by `pnpm test:harness`. `node scripts/skullet.mjs`
rebuilds the commit and compares; `--write` replaces the files. Never edit them by hand.
