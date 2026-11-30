# ADR 0015: Market logos, carried and from the venue

Owner: Dexera maintainers | Reviewed: 2026-11-29

Status: accepted on 2026-11-29. The owner asked for logos that follow Hyperliquid's listings and,
of a scheduled update, a manual script and a live proxy, chose the live proxy.

## Context

Hyperliquid lists about 180 perpetuals and Dexera carried ten logos, one of them wrong (web3icons'
`tokens/ARB` draws another project). Tickers are not identities: the spot tokens `MON`, `BERA`,
`TRUMP` and `PUMP` are other assets than the perpetuals, and web3icons' `OMNI`, `BLAST`, `MET`,
`LIT`, `STRK` and more draw other projects than Hyperliquid's. A wrong logo is worse than none.

Hyperliquid's API has no logos. Its app loads `https://app.hyperliquid.xyz/coins/<name>.svg`,
which is not documented. Its [terms](https://app.hyperliquid.xyz/terms) (June 15, 2026) grant no
license to them, forbid infringing intellectual property and automated use beyond what is
reasonable, and do not otherwise mention the icons. `robots.txt` allows the path.

## Decision

- **Carried first.** web3icons (MIT) logos whose project was confirmed are static files. They are
  keyed by market, not ticker, in `scripts/market-logos.json`, the only hand-kept list. A live
  market counts as confirmed when its price matches the project's on CoinGecko and its drawing
  matches Hyperliquid's icon; a delisted one by the drawing and name.
- **The venue's otherwise.** `GET /v1/market/logos/{instrument}` serves Hyperliquid's icon for a
  market in the catalog. A perpetual's coin names its icon, less the `k` of eight listed coins. A
  spot pair has one only if `market::hyperliquid::icons` lists the pair's coin (`@142`): Hyperliquid
  renames tokens, so `PUMP_spot` is `UPUMP`'s, not `PUMP`'s.
- **Letters otherwise.** The first two of the symbol, in the same circle, once the logo is known
  to be missing; a skeleton until then. A logo that failed is not asked for again for a minute.
- **Untrusted.** The API rebuilds every SVG from an allowlist (`market::logo`), up to 300 KiB.
  Scripts, `foreignObject`, event handlers and editor data are left out. External references,
  animation, entities, deep nesting, many `<use>` and pictures other than a small PNG inside the
  file refuse the whole logo. It is served with `nosniff` and a sandboxing policy, and shown only
  in `<img>`.
- **Private and bounded.** Browsers ask only Dexera, with a session, so Hyperliquid never learns
  who views what. Only catalog markets are read, redirects are refused, and reads stop at 8
  seconds. Answers (a logo, or that there is none) are kept a day per isolate, at most 16 MiB, and
  a day in the browser. Outages are not kept. Nothing is written to D1. Carried files are kept a
  day too, then shown while they are checked again (`apps/web/public/_headers`).

## Alternatives

- **A scheduled workflow that opens a pull request.** Reviewed and licensed, but a new coin waits
  for web3icons, and the owner preferred logos at once.
- **Loading Hyperliquid's icons in the browser.** Tells Hyperliquid what each person views.

## Consequences

- A new perpetual shows Hyperliquid's icon as soon as Hyperliquid has one, with no change here.
- The rights to the proxied icons are unverified and the path may change or vanish. To stop using
  them, return None from `HyperliquidMarket::logo`; carried logos and letters remain.
- Hyperliquid could show a wrong icon, and nobody reviews those.
