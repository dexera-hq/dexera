# Real portfolio from connected wallets

Owner: Dexera maintainers | Reviewed: 2026-12-01

## Objective and scope

Replace the simulated portfolio with real data from wallets people connect, read-only, on
Hyperliquid ([ADR 0018](../../decisions/0018-read-only-wallets.md)): choose a wallet, connect, prove
ownership, sync with visible progress, see the portfolio, manage wallets, meet every failure with
words, and disconnect with the data deleted.

Out of scope, and impossible in what is built: transactions, orders, approvals, agent or API
wallets, withdrawals, seed phrases and private keys.

## Accounting

- **Equity and P&L** are the venue's (`portfolio`), with their times. They include perpetuals, spot
  and vaults. P&L excludes deposits and withdrawals.
- **Closed trades** come from fills. A trade runs from flat to flat; partial closes belong to it and
  a reversal closes one and opens the next. `closedPnl` is gross of fees (1,993 closes of a public
  protocol vault were recomputed and all matched the gross result). A trade whose opening is before
  the covered period has no known entry fee or funding: it is shown as partial and left out of the
  statistics.
- **Fees** include builder fees, and can be negative (rebates). A spot buy's fee is taken from the
  bought token and is already in the venue's cost basis, so it counts once, when that is sold (287
  sells of public accounts were recomputed and all matched). A fee in any other token is unknown,
  never zero.
- **Funding** is its own total and is attributed to the trade open on that market.
- **Deposits, withdrawals and transfers** are not profit. An unknown ledger kind makes the affected
  totals unknown. Moves between spot and perpetuals are not flows.
- **Liquidations** are fills marked as such.
- **Sub-accounts** are excluded and said to be, with how many there are. **Vault** deposits are in
  the venue's equity and shown as one line; vault positions are not expanded. Staked HYPE, borrowed
  amounts, outcome markets and HyperEVM balances are excluded.
- **Initial coverage** originally started at most 90 days before linking. [Full wallet history](complete-wallet-history.md) supersedes this limit and the old trade retention cap. Each stream (fills, funding, ledger) records
  how far it got; figures for a period that is not wholly covered are unavailable. Opening balances
  are never invented.
- **Reconciled** with the venue: rebuilt positions with current ones; the change in equity less the
  change in P&L with the ledger's net flows.

## Budget

A sync step reads one page and writes the document and the account's step counter: 2 rows. The
first sync of an ordinary wallet is 4 to 10 steps. A page in view refreshes every five minutes, so
eight hours is 96 steps and about 200 rows a wallet. The exact limit on steps per account and day
bounds what anyone can write. A page view reads the session, the wallets and one document a wallet.

## Steps

- [x] Ownership and linking: API, contract, client, web routes, migration 0008, ADR.
- [x] Venue adapter, sync and accounting: `wallets::{venue, ledger, sync}`, a simulated
      venue for tests and offline development.
- [x] Connect and manage wallets UI, in settings.
- [x] Portfolio page on real data. Without a wallet there is none, locally too (the local demo was removed).
- [x] WalletConnect. Tested through a relay in the test with real keys and sealing, and once by hand
      over Reown's own relay. Not tried with a real wallet app.

- [x] Cleanup before merging: one accounting (the former demo calculator and its contract are gone),
      typed markets, names and steps, tables for what a movement or a refusal is called.

## Decisions

- Chat moderation took migration 0007 first, so the wallets' two became 0008 before merging.
- The owner answered on 2026-12-01: add WalletConnect; store the compact document.

## Validation

- `cargo test -p dexera-api`: forged, replayed, parallel, expired, wrong site, chain, account and
  nonce, malleable, contract and malformed signatures, owner isolation, limits, outages.
- `node --test tests/harness/wallets.test.mjs`: the Worker's statements over the real migrations in
  a local D1, including parallel use and the cascade on deletion.
- Recovery measured in Node's wasm engine, not in deployed workerd.

- Live, by hand, nothing recorded: the sync was run over public accounts picked from recent trades,
  printing only totals. Three finished before the run was stopped (6,000 to 12,000 fills, 4 to 7 steps). The flows of all 86 intervals
  agreed with the venue's; documents were 6 to 14 KB. Some accounts' positions change without a
  fill; what came before is then no longer vouched for.
- A full page of 2,000 fills parses and folds in about 4 ms in wasm (Node, M-series laptop), a
  document of 1,000 trades reads in 1.4 ms and writes in 0.8 ms. `MAX_TRIPS` is 500.

- The connect, refuse, wait, outage, rename and disconnect paths run in a browser with a pretend wallet
  (`tests/e2e/wallets.spec.ts`) and generated keys.

## Intervals

Time is cut at the venue's own observations of account value and P&L, one a UTC day. An event belongs
to the first observation at or after it, reading stops at the last one, and an observation never moves
once anything after it was read. So what a ledger sums over an interval is comparable, to the cent,
with what the venue's figures moved by. Before the last 30 days the venue keeps one a week.

## Remaining risks

- The portfolio page is tested on the simulated venue (`tests/e2e/portfolio-wallets.spec.ts`) and has
  not been shown a real wallet's records.
- A withdrawal's fee (a dollar) is not added to the withdrawal, because whether the venue's amount
  includes it was not confirmed. A difference would show in the reconciliation.
- Funding of a builder-deployed exchange whose fills were not read is unknown.

Nothing has been tried with a real wallet app. Hyperliquid's limits are per IP and Workers share
IPs, so a sync can meet a 429 that Dexera did not cause.
