# Continue a replay from the result

Owner: Dexera maintainers | Reviewed: 2026-12-12

## Outcome

After an owned replay ends, open the next closed trade in one action, in the same wallet and in Portfolio's default order (most recent close first). Show its market, direction and opening time. Open it paused at its own historical fill with the saved speed. Keep the original trade reachable. End the sequence explicitly.

## Work and evidence

- Derive one successor from the owner ledger already read by Rust. Respect the history tie breaker, skip incomplete records and validate market identifiers. Return no successor during decisions or free sessions. Cover ties, unavailable history, the last trade and account isolation.
- Update the [replay contract](../../../contracts/openapi.json). Keep the [read budget](../../engineering/deployment.md#interactive-replay-reads) at one ledger and one bounded fill page. Check actual candle coverage only when opening the next trade.
- Replace finished playback controls with an execution summary and a direct action. Compare net outcomes on a shared scale and support both touch and keyboard. Inspect light and dark renders on desktop and phone.
- Run contract generation, repository checks and built browser tests. Record results and evidence on the [replay PR](https://github.com/dexera-hq/dexera/pull/249).

## Implementation and tradeoffs

Rust selects the next settled, complete perpetual trade from the same wallet in one pass, retaining a single candidate. This keeps navigation independent of portfolio pagination, search and filters. No new market or wallet reads run for the preview. Candle and execution availability can only be confirmed when the trader chooses **Next trade**. Missing history offers another trade where one exists. A provider failure offers a retry.

The result takes focus after an exit. A timeline replaces playback controls. The difference counter and two signed bars compare both net results from a common zero. An initial phone capture placed the next action too low. **Execution details** now expands to reveal average entry, cost basis, fees and funding. The next market, side and UTC start sit alongside the primary action. Opening it resets the replay clock, position and chart while retaining the speed preference.

## Verification

- Ran `pnpm contracts:generate`, `pnpm check:web`, `pnpm check:rust` and `pnpm build`. The first build exposed nullable exit and quote values. Explicit guards and a quote fallback resolved both. Six replay unit tests and four replay HTTP tests passed, including tie order, incomplete trades, unavailable fills, other accounts and ending the sequence.
- `pnpm smoke tests/e2e/replay.spec.ts` passed all 11 cases on desktop Chromium and Pixel 7 emulation. Keyboard and tap tests verify that the next trade opens paused at the recorded opening with 4× selected, with no actual result visible. Tests also cover missing candles, the last trade and returning to the correct drawer.
- The local demo advanced from SOL to ETH in Chromium. At widths of 320, 390, 768, 1024 and 1440 pixels, **Next trade** was fully in view after exiting, with focus on the result and no horizontal overflow. These checks used browser emulation. Physical devices remain unverified.

[Watch the SOL to ETH replay in the local demo](../evidence/manual-market-replay/desktop-playback.webp)

| Result            | Light                                                                     | Dark                                                                    |
| ----------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Desktop           | [Light](../evidence/manual-market-replay/desktop-trade-result-light.webp) | [Dark](../evidence/manual-market-replay/desktop-trade-result-dark.webp) |
| Pixel 7 emulation | [Light](../evidence/manual-market-replay/mobile-trade-result-light.webp)  | [Dark](../evidence/manual-market-replay/mobile-trade-result-dark.webp)  |
