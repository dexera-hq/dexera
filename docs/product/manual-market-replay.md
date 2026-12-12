# Manual market replay

Owner: Dexera maintainers | Reviewed: 2026-12-12

## Starting a session

In Terminal, choose **Replay**, confirm the suggested minute, tap a candle or choose a UTC date, hour and minute, then select **Start replay**. The suggested start is one hour ago, capped at the last loaded candle. **Today** selects a minute an hour back, clamped at UTC midnight. **Yesterday** moves the selected time to the previous UTC day. A right-click preselects the candle in the same picker. Selection uses the candle's opening timestamp, even on a longer chart interval. Any signed-in account can replay a catalog spot or perpetual market without connecting a wallet. **Change start** shows the continuous history found in the queried window. Selecting a range fills in its starting minute for confirmation. A free session starts flat with one base unit per entry. Perpetuals also support starting short.

Portfolio currently lists closed perpetual trades. Open one and choose **Replay this trade**. The first frame starts at the actual opening execution, with its price, fee and initial quantity. Multiple fills at the same instant are processed in venue order. As the clock advances, recorded additions increase the remaining inventory cost. A partial exit reduces its acquisition cost and books its gross result and fee. The simulated exit replaces the real final close. A reversing fill allocates only its opening share of the fee to the new trade. Historical executions must be verifiable in the single bounded venue page. An incomplete page or unavailable opening price pauses the trade replay. A demo wallet uses the fixture's own hourly marks and a deterministic minute path between them. Its chart is labeled **Demo market**.

**Next candle** (keyboard **N**) reveals one closed minute. The speed menu beside **Play** sets the delay after each confirmed candle. The default **1×** waits two seconds, **2×** waits one second and **4×** waits half a second. Change speed during playback or while paused. The browser remembers the last selection for a year and uses it when opening another trade, starting a free replay or reloading. Each session starts paused. Each step still reveals one minute in order, and a pending candle finishes before the next delay starts. **Pause** keeps the last confirmed frame, including when a request is in flight. Playback stops for trade actions, a dialog, a hidden tab, a failure or the end of verified history. An open position reserves its last step for an explicit exit. Each revealed candle’s body and wick grow from the open to their recorded lengths together over 430 ms. Reduced motion draws the complete candle immediately. **Exit position** completes the session and shows the simulated net result. An owned trade also shows its recorded net result and the difference. **View original trade** reopens the exact source trade on its history page in Portfolio. Closing the drawer shows the surrounding trades with an empty search. Sessions are temporary. Reloading starts again at the selected minute. No simulated order changes wallet balances, recorded trades or portfolio statistics.

## Chart intervals

Choose **1m**, **15m**, **1h**, **4h** or **1d** beside the market, including during playback and after exit. The chart, indicators and execution markers switch together. Drawings keep their time and price anchors. A new session starts at 1m.

Changing the interval leaves the replay time, speed and position intact. In wider views **Next minute** and **Play** still advance one minute per step. The clock shows the time left in the forming candle. An order still fills at the next minute’s close. For example, a 1h view at 12:17 UTC contains only the first 17 closed minutes of the noon candle. At 13:00 that candle is complete. The next candle appears at 13:01.

A wider view can show up to 96 earlier closed candles. Earlier history stops at a gap. If the opening bucket cannot be reconstructed or there is no adjoining history, the previous view stays available. A failed read pauses playback and offers a retry. Loaded intervals stay in memory for this replay only.

## Continuing through a wallet

After an exit, the chart shows the opening and exit fills with the time held. The two net results share a zero axis. Difference is simulated net P&L minus actual net P&L. **Next trade** previews the market, side and opening time and opens that position paused at its first execution. The browser restores the chosen speed.

The sequence follows the same wallet's full history in Portfolio's default order, most recent close first, with trade ID text breaking ties. It crosses history pages and skips unsettled trades, incomplete ledger records and unsupported symbol formats. Portfolio filters apply only in Portfolio. A trade can still lack minute or execution coverage. The unavailable start offers **Next trade** when another opening exists. A provider outage offers a retry. At the end of the wallet history, **View original trade** returns to Portfolio.

## Execution convention

The UTC cursor marks the decision instant. The chart, indicators and mark-to-market use only minutes that have closed by then. At an intraminute historical opening fill the chart ends at the preceding close, and the opening position is marked at its execution price. The replay starts with its own chart settings and drawings. Realized outcomes, current prices and live dashboard context stay outside the decision screen.

An entry or exit consumes the next minute and fills at its closing price with 2 basis points of adverse slippage. Each simulated fill incurs a 5 basis point fee on executed notional. Both are fixed model estimates. The calculation uses eight-decimal fixed-point arithmetic. Open P&L includes booked fees and funding. A completed position also includes its simulated exit fee.

For perpetuals, only observed hourly rates count. A positive rate debits a long and credits a short. Each settlement strictly after entry and through exit uses the quantity held immediately before settlement × the last closed minute's price × the observed rate. The minute price approximates the historical oracle. Settlement uses the venue's timestamp, including publication just after the hour, and precedes an execution at the same instant. See [Hyperliquid funding](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding).

## Coverage and reproducibility

A market window covers up to 120 preceding one-minute candles for indicators and 180 decision minutes. The end is capped at the last closed minute. Playable periods are contiguous runs actually returned for that market. Only the boundaries of later runs are exposed. A missing candle or unverifiable hourly settlement cuts a run. The final minute of an open position is reserved for its exit.

Recent history comes through the existing market adapter. Older dates depend on stored one-minute rows. Lean storage and exchange retention mean that a wallet can have a complete historical trade outside available chart coverage. Choosing another start checks another bounded window. A provider failure pauses the current decision for retry. A change in the pinned market data or the starting position after wallet resynchronization requires a fresh replay.

See the [interaction evidence](../plans/completed/replay-interaction.md) for browser screenshots and exercised markets.
