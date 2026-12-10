# Complete wallet history

Owner: Dexera maintainers | Reviewed: 2026-12-09

## Objective

Import every available Hyperliquid fill, funding payment and transfer from the start of its history.
A closed trade can precede the first equity observation. Existing linked wallets need the same
history even while their owner is offline.

## Implementation and acceptance

- Start each stream at epoch, keep resumable pagination and distinguish exchange truncation.
- Backfill existing ledgers through the owner-scoped sync with its revision guard and retry path.
- Retain available closed trades and page large histories independently of the equity chart.
- Verify a new and a previously synced wallet, upstream failure, concurrent writes, period filters
  and a public-data replay with 29 closed trades. Keep addresses and provider payloads out of source.
- Run the repository checks and record the deployment and browser evidence separately.

See [wallet ownership and accounting](../../decisions/0018-read-only-wallets.md).

## Verification

A local Worker read the public Hyperliquid records through the real adapter. Starting with a
previously connected wallet with seven stored closed positions, a scheduled invocation rebuilt
29, completed the migration and cleared its queue entry. The owner-scoped portfolio API returned
29 closed positions and a statistics count of 29. Playwright selected All time and observed
“29 of 29 trades” in Trade history. No private ledger or wallet address is checked in.

`pnpm contracts:generate` and `pnpm check` passed locally. The D1 harness passed after generating
the updated SQL contract. Browser snapshots and runtime ledgers stayed outside the repository.

Regression coverage includes pre-curve fills, more than one page of closed positions, migration
retries, D1 ownership and concurrent saves. The venue's fill retention still limits what a newly
linked wallet can import. The release workflow records CI and production deployment separately.
