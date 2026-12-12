# Change the replay chart interval

Owner: Dexera maintainers | Reviewed: 2026-12-12

## Outcome

Use the [terminal](../../engineering/frontend.md#trading-terminal) interval control in free and owned replays. Support 1m, 15m, 1h, 4h and 1d while keeping the [minute execution convention](../../product/manual-market-replay.md#execution-convention). A switch must keep the position, decision clock, speed, drawings and indicators. Changing the view must never reveal a later high, low, close, volume or result.

## Plan and evidence

- The initial 120 minutes alone cannot give an hourly or daily chart useful context. Add an optional, rate-limited read to the pinned Rust frame for closed historical candles before the starting bucket. Build the start of that bucket from closed hours and verified minutes only. Bound each read and document the [cost](../../engineering/deployment.md#interactive-replay-reads).
- Reuse the Arc control and chart engine. Keep older candles in memory for this replay. Extend only with revealed minutes. Handle gaps, stale requests, retry, keyboard and touch. Make the one-minute step clear at larger scales.
- Regenerate the contract. Test UTC boundaries, historical OHLCV, isolation, failures and unchanged execution results. Run repository checks, build and browser tests. Review light and dark captures for desktop and emulated phones and update [PR #249](https://github.com/dexera-hq/dexera/pull/249).

## Implementation and verification

The shared Arc SegmentedControl changes the chart, including while playback is waiting for a response. **Next minute** names the decision step on larger intervals. The clock shows the remaining time in a forming candle. The viewport resets for a new scale while the same chart instance keeps drawings and indicators. Larger candles update their close as each minute arrives. The chart reserves vertical space for its controls and OHLC legend.

Rust bounds the optional chart response to 96 previous closed candles and one partial candle at the start. The browser extends the last bucket and starts new UTC buckets from confirmed minutes. A gap truncates older history. A missing prefix or failed provider read leaves the last valid view in place. Switching back uses the in-memory context and recomputes from the pinned start, so retries cannot double-count volume. The simulation horizon remains 180 minutes.

- Ran `pnpm contracts:generate`, `pnpm check`, `pnpm build` and `pnpm smoke tests/e2e/replay.spec.ts`. All 14 focused browser cases passed. The first type check caught an optional CSS module class. Initial browser checks also captured a transitioning button label and matched both the chart error and the route announcer. The checks now target the position metrics and chart alert directly.
- Rust tests compare OHLCV to the starting minutes, reject unpinned contexts, cut history at gaps and verify identical exit results. Browser tests change intervals with RSI enabled, switch during a pending autoplay minute, retry a failed read, discard a superseded request and open a daily chart on a demo trade. Web unit tests exercise midnight, partial and complete UTC buckets, and a future high excluded at the cursor.
- The local Worker read HYPE/USDC spot and SOL perpetual through Hyperliquid at 13:58 UTC on December 12. Each of the four wider intervals returned 96 closed candles and one partial candle matching the last confirmed minute close. Repeated exits across the hour returned identical results including funding.
- Reviewed Chromium layouts at 320, 390, 768, 1024 and 1440 pixels with neutral and blue accents. The captures below use the local demo. Phones were emulated. Availability of older history depends on the market.

[Watch the SOL replay change scale at 4×, pause, return to 1m, exit and continue to ETH](../evidence/manual-market-replay/desktop-playback.webp)

| Hourly SOL/USDC with RSI | Light                                                                 | Dark                                                                |
| ------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Desktop                  | [Light](../evidence/manual-market-replay/desktop-interval-light.webp) | [Dark](../evidence/manual-market-replay/desktop-interval-dark.webp) |
| Pixel 7 emulation        | [Light](../evidence/manual-market-replay/mobile-interval-light.webp)  | [Dark](../evidence/manual-market-replay/mobile-interval-dark.webp)  |
