# Manual market replay

Owner: Dexera maintainers | Reviewed: 2026-12-11

## Starting a session

In Terminal, select a candle and choose **Replay from here** on the chart. A right-click on a candle also opens it directly. Any signed-in account can replay a spot or perpetual market from the terminal catalog. **Playable periods** accepts a different UTC minute. A free session starts flat, with an order size of one base unit. Spot supports buying and selling that unit. Perpetuals also support starting short.

In Portfolio, open a closed trade and choose **Replay this trade**. The position starts immediately before its final closing execution. Quantity, remaining cost, realized result from partial closes, fees already paid and funding already booked carry into the simulation. A reversal assigns only the closing share of its fee to the old trade. An older ledger can recover its basis from a unique closing fill at the recorded millisecond. An incomplete position or ambiguous fill leaves this replay unavailable.

**Next candle** reveals one closed minute. **Exit position** completes the session and shows the simulated net result. An owned trade also shows its recorded net result and the difference. **View original trade** reopens the exact source trade in Portfolio. Sessions are temporary. Reloading starts again at the selected minute. No simulated order changes wallet balances, recorded trades or portfolio statistics.

## Execution convention

The UTC cursor marks the decision instant. The chart, indicators and mark-to-market use only minutes that have closed by then. At an intraminute historical fill the chart ends at the preceding close. The replay starts with its own chart settings and drawings. Realized outcomes, current prices and live dashboard context stay outside the decision screen.

An entry or exit consumes the next minute and fills at its closing price with 2 basis points of adverse slippage. Each simulated fill incurs a 5 basis point fee on executed notional. Both are fixed model estimates. The calculation uses eight-decimal fixed-point arithmetic. Open P&L includes booked fees and funding. A completed position also includes its simulated exit fee.

For perpetuals, only observed hourly rates count. A positive rate debits a long and credits a short. Each settlement strictly after entry and through exit uses quantity × the last closed minute's price × the observed rate. The minute price approximates the historical oracle. Settlement uses the venue's timestamp, including publication just after the hour, and precedes an execution at the same instant. See [Hyperliquid funding](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding).

## Coverage and reproducibility

A market window covers up to 120 preceding one-minute candles for indicators and 180 decision minutes. The end is capped at the last closed minute. Playable periods are contiguous runs actually returned for that market. Only the boundaries of later runs are exposed. A missing candle or unverifiable hourly settlement cuts a run. The final minute of an open position is reserved for its exit.

Recent history comes through the existing market adapter. Older dates depend on stored one-minute rows. Lean storage and exchange retention mean that a wallet can have a complete historical trade outside available chart coverage. Choosing another start checks another bounded window. A provider failure pauses the current decision for retry. A change in the pinned market data or the starting position after wallet resynchronization requires a fresh replay.

See the [browser evidence](../plans/completed/manual-market-replay.md#verification) for screenshots and exercised markets.
