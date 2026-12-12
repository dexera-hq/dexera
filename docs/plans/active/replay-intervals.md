# Change the replay chart interval

Owner: Dexera maintainers | Reviewed: 2026-12-12

## Outcome

Use the [terminal](../../engineering/frontend.md#trading-terminal) interval control in free and owned replays. Support 1m, 15m, 1h, 4h and 1d while keeping the [minute execution convention](../../product/manual-market-replay.md#execution-convention). A switch must keep the position, decision clock, speed, drawings and indicators. Changing the view must never reveal a later high, low, close, volume or result.

## Plan and evidence

- The initial 120 minutes alone cannot give an hourly or daily chart useful context. Add an optional, rate-limited read to the pinned Rust frame for closed historical candles before the starting bucket. Build the start of that bucket from closed hours and verified minutes only. Bound each read and document the [cost](../../engineering/deployment.md#interactive-replay-reads).
- Reuse the Arc control and chart engine. Keep older candles in memory for this replay. Extend only with revealed minutes. Handle gaps, stale requests, retry, keyboard and touch. Make the one-minute step clear at larger scales.
- Regenerate the contract. Test UTC boundaries, historical OHLCV, isolation, failures and unchanged execution results. Run repository checks, build and browser tests. Review light and dark captures for desktop and emulated phones and update [PR #249](https://github.com/dexera-hq/dexera/pull/249).
