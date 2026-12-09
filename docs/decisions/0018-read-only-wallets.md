# ADR 0018: Read-only wallets and a portfolio of real data

Owner: Dexera maintainers | Reviewed: 2026-12-01

Status: accepted on 2026-12-01 for what is built, by the owner's request: "For real portfolio, let's
allowing connecting wallet, and the full process of it." Resolves the reading part of "DEXs and
wallets" and the portfolio part of "Database beyond auth" in [open decisions](open.md). It grants no
execution authority; trading from Dexera needs another decision.

## Context

The portfolio page showed a local simulation and nothing in production. People hold their funds in
their own wallets on Hyperliquid, whose records are public by address. What is missing is which
addresses are theirs. Who holds an address is private even though the address is not.

## Decision: ownership

- **What is asked of a wallet.** Its address (`eth_requestAccounts`, and `eth_chainId` beside it)
  and one `personal_sign` over plain text. Nothing else exists in the code: no transaction, order,
  token approval, typed data, agent or API wallet, network switch, withdrawal, seed phrase or private key.
  EIP-191's prefix keeps what `personal_sign` signs from being a transaction or typed data.
- **The message** is [EIP-4361](https://eips.ethereum.org/EIPS/eip-4361), written by the API from
  its own configuration (`SITE_ORIGIN`) and never parsed back from a request: the signature is
  checked against the stored text. It names the domain, address, chain, a 128 bit nonce, its issue
  and expiry times, the purpose (`urn:dexera:link-wallet:read-only`) and the Dexera username it will
  be linked to, and says that it moves no funds and grants no permission.
- **Single use.** It lives five minutes, belongs to one account, and is taken in one D1 transaction
  by the first attempt, right or wrong. A new one erases the account's earlier one. Twenty an hour
  per account are counted by the statement that stores them.
- **Verification** is Rust: RustCrypto's `k256` and `sha3` (MIT or Apache-2.0, maintained, no
  `unsafe` of ours, no `eval`). One recovery takes 0.8 ms in a cold wasm instance and 0.2 ms in a
  warm one on an M-series laptop, of 10 ms allowed. High-s signatures, odd recovery bytes, short
  forms and other encodings are refused.
- **Contract wallets are refused**, in words. Checking one ([EIP-1271](https://eips.ethereum.org/EIPS/eip-1271))
  means calling its contract through an RPC provider, a service Dexera does not have. A signature
  that is not 65 bytes is answered `contract_wallet`. A contract wallet whose owner signs with an
  ordinary 65 byte signature is answered as a mismatch, because that key is not the address.
- **An address may be linked to several accounts**, once in each. The data is public, so a second
  link reveals nothing new, while refusing it would tell whoever proves the address that another
  account holds it, and would let a lost account keep an address hostage. No query looks an address
  up across accounts, and no index allows it.
- **Linking is not signing in.** It needs a session, returns none, and no route maps an address to
  an account.
- Five wallets per account. Paths name a wallet by a random id, never its address.

## Decision: what is stored

| What                                                                                         | Until                                                                  |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Address, name, when linked and verified                                                      | Disconnected, or the account is deleted (cascade)                      |
| The message and its address                                                                  | Signed, replaced, or the daily cleanup once a day old                  |
| A row saying a message was made, without text or address, which the limit counts             | The daily cleanup once a day old                                       |
| One document per wallet (next PRs): closed trades, daily totals, last positions and balances | Disconnected, or the account is deleted (cascade). Raw fills are never |

The owner approved storing the document on 2026-12-01. There is no account deletion yet; the
foreign keys already delete all of this with the account. D1 Time Travel keeps deleted rows
restorable for 30 days on Workers Paid (seven on the free plan it was decided on; ADR 0022). Addresses and names are never logged (`WalletAddress`
has no `Display` and its `Debug` hides it), put in URLs or fixtures, shown to other people, or sent
to a model. Asking Hyperliquid about an address tells it that Dexera asked, from a Cloudflare
address, and nothing about the person.

## Decision: data

Hyperliquid's documentation and API were read on 2026-12-01.

| Read by address                                | Weight (of 1,200 a minute per IP) | Bounds                                                                                   |
| ---------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------- |
| `clearinghouseState`, `spotClearinghouseState` | 2 each                            | Now                                                                                      |
| `portfolio`                                    | 20                                | Account value and P&L over a day, week, month and all time, up to the moment it is asked |
| `userFillsByTime`                              | 20, and 1 per 20 fills            | 2,000 a page, oldest first; only the latest 10,000 exist                                 |
| `userFunding`                                  | 20, and 1 per 20                  | 500 a page, oldest first                                                                 |
| `userNonFundingLedgerUpdates`                  | 20, and 1 per 20                  | 2,000 a page, oldest first                                                               |
| `subAccounts`, `userVaultEquities`, `userFees` | 20 each                           | Now                                                                                      |

Three designs were compared:

- **Live on every view.** An active trader's history is about 600 weight and 3.5 MB of JSON: half
  the minute's budget of an IP that also serves market data, and more than 10 ms to parse.
- **Cached in isolates.** The same cost for each isolate and each cold start.
- **Fills stored incrementally.** A page read once and folded at once. Storing each fill would
  write 10,000 to 30,000 rows for one active wallet, of the 100,000 a day everything shares.

Chosen: read incrementally, fold each page into one compact document and write that, one row. The
venue's own account value and P&L are the figures shown; what is computed from fills is reconciled
with them and the difference is shown. Details are in the [plan](../plans/completed/real-portfolio.md).

### Full available history (2026-12-09)

Read fills, funding and transfers from epoch on the first sync. Hyperliquid supplies the equity
observations separately. The first observation starts the chart. Closed trades can be older.
Migration 0009 queues every already linked wallet for the same owner-scoped, resumable replay.
The API retains the previous ledger while the new one is incomplete. Large documents use ordered
1 MiB parts in the same revision-checked D1 transaction. Disconnecting cascades to both parts and queue.
The [verification plan](../plans/completed/complete-wallet-history.md) records the acceptance checks.

## Decision: connecting

Injected wallets found by [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963) come first, without a
dependency or a service.

Wallets in other apps and devices connect through WalletConnect (Reown), accepted by the owner on
2026-12-01 after being told that its relay sees each person's IP, and that its licence is a custom
one, free to 500 monthly users, whose terms may ask trading platforms for an enterprise agreement.
The owner created the Reown project and gave its id, which is public by nature and in the source;
Reown limits it to the domains allowed in its dashboard.

- **One method.** The session is proposed for `personal_sign` on Ethereum and Arbitrum, without
  events. The adapter answers the same three requests as a wallet in the browser and passes on no
  other, whatever methods the wallet grants.
- **Nothing kept.** Keys and sessions live in memory. The session ends, and the relay's socket
  closes, once the wallet is linked, refused or the dialog closes. Telemetry is off.
- **Nothing until chosen.** The library and its hosts (`relay.walletconnect.org`, and the hidden
  frame of `verify.walletconnect.org`, with which wallets check the site's domain) are loaded when
  someone chooses "Wallet app", and never by the server.
- **The peer is untrusted.** Its name is cleaned, its icon never fetched, and only an https link of
  its own is offered to go back to it.
- **Dependencies.** `@walletconnect/sign-client` 2.26.1, custom licence: served at
  `/licenses/walletconnect.txt` with the notice it asks for, linked where its code is shown. `uqr`
  0.1.3 (MIT, no dependencies) draws the code.

## Era

Era never receives real holdings. It is a local mock, its attachments read simulated wallets
only (say the Demo wallet's, or that none is connected), and the production portfolio is not connected to it.

## Local development

`pnpm dev` has a wallet of its own, found and asked like any other, whose signatures the API checks
as it does everyone's. Its keys are hashes of public words and protect nothing. Where
`PORTFOLIO_DATA=mock` is configured, which is refused outside local configuration, the API reads its four
addresses from the simulated venue and every other address from the configured one. Elsewhere they
are ordinary addresses. Production builds have none of its code.
Nothing else differs: without a wallet local development has no portfolio either.

## Alternatives

- **Pasting an address.** Simple, and anyone could label anyone's address as theirs.
- **A library** (wagmi, viem, RainbowKit, SIWE). Hundreds of kilobytes for two requests, and they
  carry the transaction code this must not have.
- **A global lock on an address.** See above.

## Consequences

Smart contract wallets cannot connect. Over 500 monthly users, or 2.5 million relay calls, Reown asks
for a paid licence. `SITE_ORIGIN` must match the address people open, or wallets
warn about the mismatch, as they should.
