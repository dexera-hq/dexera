# Continue a replay from the result

Owner: Dexera maintainers | Reviewed: 2026-12-12

## Outcome

After an owned replay ends, open the next closed trade in one action, in the same wallet and in Portfolio's default order (most recent close first). Show its market, direction and opening time. Open it paused at its own historical fill with the saved speed. Keep the original trade reachable. End the sequence explicitly.

## Work and evidence

- Derive one successor from the owner ledger already read by Rust. Respect the history tie breaker, skip incomplete records and validate market identifiers. Return no successor during decisions or free sessions. Cover ties, unavailable history, the last trade and account isolation.
- Update the [replay contract](../../../contracts/openapi.json). Keep the [read budget](../../engineering/deployment.md#interactive-replay-reads) at one ledger and one bounded fill page. Check actual candle coverage only when opening the next trade.
- Replace finished playback controls with an execution summary and a direct action. Compare net outcomes on a shared scale and support both touch and keyboard. Inspect light and dark renders on desktop and phone.
- Run contract generation, repository checks and built browser tests. Record results and evidence on the [replay PR](https://github.com/dexera-hq/dexera/pull/249).
