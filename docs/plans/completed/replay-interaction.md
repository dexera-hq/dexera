# Replay entry and interaction

Owner: Dexera maintainers | Reviewed: 2026-12-11

## Outcome

Start an owned replay at the trade's first execution, reveal historical prices and subsequent size changes as the cursor advances, and keep the actual outcome hidden until exit. A terminal user chooses the starting candle or a UTC minute and sees the selection before starting. Make time progression, position changes and costs readable on desktop and touch.

## Work and evidence

1. Verify the entry timestamp in the portfolio link and API, and compare demo-wallet executions with the market behind the chart. Use the wallet's venue for the historical opening leg, including reversals and fees. Only read the bounded replay window. Keep simulated demo prices on the demo venue's price path.
2. Replace the ambiguous chart action with an explicit starting-point selection. Place the time controls and progress rail below the chart. Put date selection and execution assumptions behind task-specific controls. Animate minute and position transitions and honor reduced motion.
3. Exercise a multi-fill example, point-in-time funding, both entry points, missing market data, rate limits and the responsive controls. Refresh visual evidence, contracts, affected docs, the existing PR and the local preview. The separate journal PR remains independent.

## Implementation and evidence

The first owned frame uses the venue opening time and execution price. In the local demonstration a 10 SOL long opened at 160 USDC on November 8 at 00:00:02 UTC. Its first chart close and opening fill both read 160. The demo, with a public market adapter configured for the terminal, reported a simulated net of −1.90812637 after two steps and a recorded net of +57.278. The public terminal and the mock wallet use separate price paths.

The regression suite checks equity and inventory across opening, scaling in, reducing and reversing, the share of each fee, missing fills, timestamp cutoffs, funding, repeatability and ownership. The browser walks through touch selection, explicit UTC confirmation, changing the start, viewing costs, stepping with the keyboard, exiting and returning to the original trade. An outage retains the previous decision for retry. An early browser run exposed an empty date parsing as a valid timestamp. The selection now requires a nonempty minute before enabling **Start replay**.

[Watch four candle advances and the simulated exit in the local SOL replay](../evidence/manual-market-replay/desktop-playback.webp).

| Browser                  | Choose a candle                                                      | Spot position                                                      | Owned result                                                               |
| ------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Desktop, dark            | [Picker](../evidence/manual-market-replay/desktop-picker-dark.webp)  | [Replay](../evidence/manual-market-replay/desktop-spot-dark.webp)  | [Result](../evidence/manual-market-replay/desktop-trade-result-dark.webp)  |
| Desktop, light           | [Picker](../evidence/manual-market-replay/desktop-picker-light.webp) | [Replay](../evidence/manual-market-replay/desktop-spot-light.webp) | [Result](../evidence/manual-market-replay/desktop-trade-result-light.webp) |
| Pixel 7 emulation, dark  | [Picker](../evidence/manual-market-replay/mobile-picker-dark.webp)   | [Replay](../evidence/manual-market-replay/mobile-spot-dark.webp)   | [Result](../evidence/manual-market-replay/mobile-trade-result-dark.webp)   |
| Pixel 7 emulation, light | [Picker](../evidence/manual-market-replay/mobile-picker-light.webp)  | [Replay](../evidence/manual-market-replay/mobile-spot-light.webp)  | [Result](../evidence/manual-market-replay/mobile-trade-result-light.webp)  |

Window limits are 120 warm-up minutes and 180 decision minutes. Real wallets require historical one-minute bars and one verifiable execution page. The local demo supplies synthetic minutes aligned with its recorded fills. Its minute volume is unavailable. The independent [journal PR](https://github.com/dexera-hq/dexera/pull/216) was open when checked. Completed replays link to the original trade drawer.

## Verification commands

`pnpm contracts:generate`, `pnpm check` and `pnpm build` passed. A full local `pnpm smoke` run passed all 282 browser cases. After the final picker focus, chart scale and hit testing changes, the five focused replay cases passed again against a fresh production build, including the desktop right-click and touch paths. The local preview also replayed HYPE/USDC spot and SOL perpetual through the public Hyperliquid adapter. Each started with 120 closed candles. Repeating the exact orders produced identical frames and net results. The SOL example at 12:58 UTC on December 11 paid 0.05729001 USDC in fees and 0.00022303 USDC in funding.
