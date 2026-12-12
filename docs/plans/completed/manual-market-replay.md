# Manual market replay

Owner: Dexera maintainers | Reviewed: 2026-12-11

## Outcome and acceptance

The original [planning commit](https://github.com/dexera-hq/dexera/commit/44fd397) precedes the implementation. The terminal launches wallet-free sessions on catalog markets. The initial delivery resumed a trade before its final closing fill. The [interaction revision](replay-interaction.md) now starts it at the recorded opening execution. The trader advances through closed one-minute bars, chooses an exit and compares the simulated net result with the recorded trade. The final action opens the exact source drawer in Portfolio.

The [product model](../../product/manual-market-replay.md) describes fees, adverse slippage, hourly funding, fixed-point arithmetic and the clock used for decisions. The [interactive read budget](../../engineering/deployment.md#interactive-replay-reads) covers the public window and the private ledger. All screen data except availability boundaries is limited to the cursor. Only a completed owned trade receives the actual result.

## Private observation dependency

Private observations belong to Alex's separate [PR #216](https://github.com/dexera-hq/dexera/pull/216). At the owner's request the replay branch starts on main and carries only the replay implementation. It adds no journal API, editor, database migration or storage. **View original trade** opens the existing Portfolio drawer using the full wallet and trade number. Once the independent journal work is accepted, that same drawer is the integration point for saving an observation. Acceptance of a journal write belongs to that subsequent integration.

## Verification

Native router tests iterate the mock spot and perpetual catalog, pin reported data, enforce owner isolation, recover old pre-exit basis from the closing millisecond, refuse changed or unavailable history and confirm that holdings and trades survive a simulation unchanged. Rust arithmetic checks include partial closes and additions, reversals, fees, slippage and funding published on and just after the hour.

All five replay browser cases passed on the built app. Browser acceptance covers the free and owned flows, the closed-trade return link, the decision clock, a gap and retry through a provider outage. Screenshots use the built local application, fixture accounts and a Pixel 7 emulator. Wallet trade history can outlast the one-minute bars needed to replay it. The tickets and chart use the actual observed window.

| Browser        | Spot position                                                                  | Owned trade after exit                                                             |
| -------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Desktop, dark  | [Chart and controls](../evidence/manual-market-replay/desktop-spot-dark.webp)  | [Net comparison](../evidence/manual-market-replay/desktop-trade-result-dark.webp)  |
| Desktop, light | [Chart and controls](../evidence/manual-market-replay/desktop-spot-light.webp) | [Net comparison](../evidence/manual-market-replay/desktop-trade-result-light.webp) |
| Mobile, dark   | [Chart and controls](../evidence/manual-market-replay/mobile-spot-dark.webp)   | [Net comparison](../evidence/manual-market-replay/mobile-trade-result-dark.webp)   |
| Mobile, light  | [Chart and controls](../evidence/manual-market-replay/mobile-spot-light.webp)  | [Net comparison](../evidence/manual-market-replay/mobile-trade-result-light.webp)  |

A separate run on local Workers used the live Hyperliquid adapter. Its catalog returned 199 instruments. HYPE/USDC spot and SOL perpetual each revealed 120 warm-up bars for the December 11 12:58 UTC start, advanced, entered and exited without a connected wallet. The simulated SOL position incurred 0.05729001 USDC fees and −0.00022303 USDC funding. Commands used for verification include `pnpm contracts:generate`, `pnpm check`, `pnpm build` and `pnpm smoke`.
