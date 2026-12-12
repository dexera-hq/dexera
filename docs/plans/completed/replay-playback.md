# Replay playback and start selection

Owner: Dexera maintainers | Reviewed: 2026-12-12

## Outcome and evidence

Use the same visual UTC day and time controls in Terminal and in a replay. Keep candle selection, add recent starting points, and allow a single action to start from a suggested minute. Animate the body and wick of each newly revealed candle from its open to its verified OHLC geometry, with immediate rendering for reduced motion.

Play advances one closed minute per tick with the existing bounded frame request. Keep Next candle. Stop on pause, tab hiding, trade actions, an error, a gap or the last usable step. Test sequential requests, the ability to stop, keyboard and touch.

Resolve a portfolio return link to the page containing the exact owned trade. Keep history search empty and the surrounding rows visible, including when the trade is beyond the first page. Verify the Rust query, web transport, real browser journeys and responsive visual evidence. Publish on the existing replay PR.

## Verification

The demo wallet reproduced the original bug with the short trade ID in the search field. After the change, closing the same trade drawer returned 77 trade rows and an empty search. The Rust test with 529 trades selects a trade on page two, checks the returned page and confirms the full matching count. The same portfolio request resolves the page and matches the full wallet and trade number.

The calendar and time controls are shared by both entry points. Keyboard, pointer and touch selection cover the chart, a calendar day, both UTC shortcuts and a specific minute. The renderer test measures the body and wick lengths at the start, midpoint and end of a reveal. The previous candle stays at its final size throughout. Browser coverage exercises manual and automatic playback, pausing a pending frame, reserving the final minute for an exit and retrying after an outage.

The first browser run reported the intentionally cancelled GET when Pause aborted the held step. The test now identifies that specific request, asserts its abort and still checks the previous cursor. The first full static check found a missing default for the portfolio anchor in the reference test. The fixture now supplies it. Validation commands included `pnpm contracts:generate`, `pnpm check`, `pnpm build` and `pnpm smoke`.

The speed menu offers 1×, 2× and 4×. A browser-clock test on desktop and Pixel 7 emulation selects 2× during playback and 4× during a held request. It checks the one-second and half-second delays, confirms that the pending minute completes once, and pauses before stepping manually. The ten focused replay cases passed locally.

[Watch the local SOL replay advance at 4×, pause, step, exit and continue to ETH](../evidence/manual-market-replay/desktop-playback.webp).

| Start selection and speed | Terminal                                                             | Replay calendar                                                          | Playback speed                                                     |
| ------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Desktop, dark             | [Picker](../evidence/manual-market-replay/desktop-picker-dark.webp)  | [Calendar](../evidence/manual-market-replay/desktop-calendar-dark.webp)  | [Speed](../evidence/manual-market-replay/desktop-speed-dark.webp)  |
| Desktop, light            | [Picker](../evidence/manual-market-replay/desktop-picker-light.webp) | [Calendar](../evidence/manual-market-replay/desktop-calendar-light.webp) | [Speed](../evidence/manual-market-replay/desktop-speed-light.webp) |
| Pixel 7 emulation, dark   | [Picker](../evidence/manual-market-replay/mobile-picker-dark.webp)   | [Calendar](../evidence/manual-market-replay/mobile-calendar-dark.webp)   | [Speed](../evidence/manual-market-replay/mobile-speed-dark.webp)   |
| Pixel 7 emulation, light  | [Picker](../evidence/manual-market-replay/mobile-picker-light.webp)  | [Calendar](../evidence/manual-market-replay/mobile-calendar-light.webp)  | [Speed](../evidence/manual-market-replay/mobile-speed-light.webp)  |
