# Market logos

Owner: Dexera maintainers | Reviewed: 2026-11-29

## Objective and scope

A logo for every market the app can show wherever its identity is certain, and a deliberate
fallback elsewhere. Decision and sources: [ADR 0015](../../decisions/0015-market-logos.md).

## Coverage on 2026-11-29, live Hyperliquid catalog

| Markets                               | Before | Carried | From the venue | Letters |
| ------------------------------------- | ------ | ------- | -------------- | ------- |
| Active perpetuals (177 the API lists) | 10     | 95      | 76             | 6       |
| Listed spot markets (17)              | 1      | 6       | 8              | 3       |
| Delisted perpetuals (56 at the venue) | 0      | 19      | 33             | 4       |

Before, ARB's logo was another project's. Hyperliquid lists 179 perpetuals; `S` and `W` could not
be an `InstrumentId` then and are listed since
([ADR 0011](../../decisions/0011-hyperliquid-market-data.md)): `S` carries Sonic's logo and `W`
shows the venue's. Delisted markets enter the catalog only if Dexera listed them first.

Unresolved:

- BRETT, HMSTR, kNEIRO, GOAT, PNUT, AERO: Hyperliquid's file is over 300 KiB (414 KiB to 3 MiB),
  and web3icons has none.
- XMR2, HXMR: third parties' bridged Monero, not certainly Monero's mark. CIGAR: no icon anywhere.
- Delisted CANTO and MYRO: Hyperliquid has no icon. HPOS and CATI: over the limit.

Not carried although web3icons has the ticker, so the venue's is shown: it draws another project
(CYBER, OX, MAV, AI, PIXEL, OMNI, SPX, LAYER, MET, LIT, SOPH, TAO), or its drawing could
not be matched to Hyperliquid's (AAVE, SNX, APE, YGG, IMX, FXS, OM, BLZ, SHIA, UNIBOT, USTC). ARB,
APT, STX, STRK, MOVE and BLAST use the network's logo instead. Notes on single logos are in
`scripts/market-logos.json`.

## Acceptance

- Every listed logo has a file and every file is listed; the generated lookup matches.
- A market never shows another asset's logo because of its ticker, spot or perpetual.
- Unsafe SVG is rebuilt or refused; a missing file, an outage and no logo show letters in place.
- Only our own origin is contacted, and only logos near the viewport load.

## Evidence

- `node scripts/market-logos.mjs --write` and `--audit` (prices, token ids, coverage).
- `pnpm check`, `pnpm build`, `pnpm check:bundles` and `pnpm smoke` (131 passed after merging #181). A first smoke run
  failed only in the new spec, whose sign-up used the wrong request context.
- Chromium on live data, desktop (1280x800) and phone (Pixel 7), dark and light: market search,
  picker, alert dialog, alerts, toast, notifications and portfolio, plus every logo failing.
  Screenshots are in `.artifacts/market-logos/`. Light was forced, as the app ships dark. Delisted
  markets were seeded into the local catalog. Opening the search asked for 3 logos, not 194.

## Limits

- Not run on deployed Workers: the CPU time of a 300 KiB rebuild (about 2 ms natively) and
  Hyperliquid's answers to Cloudflare's addresses are unmeasured there.
- A market without a logo logs a 404 in the browser console once a day.
