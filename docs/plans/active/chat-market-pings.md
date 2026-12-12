# Chat pings for markets and rooms

Owner: Dexera maintainers | Reviewed: 2026-12-12

## Objective

Let people in terminal chat rooms ping markets with `$` and rooms with `#`, with the same
suggestion list `@` gives people. A pinged market renders as a chip with its logo, ticker and the
price when the message was sent, and clicking it switches the chart. A pinged room renders by name
for those who can open it and opens on click. A private room's name never reaches anyone outside
it: they see `#no-access`, as in Discord.

### Scope

- **In scope:**
  - Rust API: parse up to 5 distinct `$<INSTRUMENT_ID>` pings, snapshot `last` price and 24h
    change from `MarketData::last_prices` at post time (keeping snapshots on edit), store them as
    JSON in `chat_messages.pings` (`0012_chat_market_pings.sql`) and expose `pings` on
    `RoomMessage`. Room pings are stored as `<#room id>` in the body; mention notifications quote
    them as `#room`.
  - Contracts: `MarketPing`, `pings` and `API_LIMITS.room_message_pings`.
  - Frontend:
    - Arc `mention-input` gains a `market` kind (`$`), channel icons and `mentionRange`;
      `ChatComposer` passes `channels` and `markets` and sends the draft's `mentions`.
    - `$` suggests listed markets (those pinged in the room lately, then perpetuals, then spot)
      with logo, tag and asset name. `#` suggests every room in the person's directory, private
      ones with a lock. The composer toolbar carries `#` and `$` buttons that open the lists.
    - A token named in passing (`Btc will improve right?`) is offered as one dismissible pill in
      the composer toolbar, which turns the word into the market's ping in place.
    - People, rooms and markets ping as chips styled like the assistant's attachment chips, each
      kind with its own hue (`--ping-person`, `--ping-room`, `--ping-market`), in the message
      and as tokens in the composer. A person shows their picture (an at sign when the room has
      not seen them) and a mention of the reader is filled. A room shows a hash, or a padlock
      when private, and opens the room, or reads as a muted `no-access` chip. A market shows its
      logo, ticker, snapshot price and an arrow in the gain or loss color, with a hover card
      (asset name, price, 24h change).
    - Editing, copying and reply previews read pings by room name and save them back as ids.
  - Tests: Rust unit and integration tests, API client tests, web unit tests and a Playwright
    test on phone covering both kinds and the private room case.
- **Out of scope:**
  - Live prices on past messages (the owner chose the snapshot at send time).
  - The assistant's composer, and notifications for pinged rooms.

## Context and sources

- Owner requests: snapshot price, inline chip and perpetual before spot (2026-12-11); `$` and
  `#` pings that work like `@`, with private rooms hidden from outsiders (2026-12-12); every ping
  drawn like the assistant's chips, in the composer too, and no "Open chart" line in the market
  card (2026-12-12).
- [Chat rooms plan](../completed/chat-rooms.md)
- [Backend and contracts](../../engineering/backend.md)
- [Frontend and UI](../../engineering/frontend.md)
- [UI sources](../../../apps/web/UI-SOURCES.md)
- [Workers Paid budgets](../../engineering/deployment.md#plan-and-budgets)

## Decisions

- **Market pings are plain text (`$BTC-PERP`).** Copy and paste, reply excerpts, notifications,
  moderation context and editing stay readable, perpetual and spot stay distinct, and dollar
  figures (`$94,250`) never collide: a `$` query must start with a letter.
- **Room pings store the id (`<#room id>`), resolved on the reader's client.** Storing the name
  would leak a private room's name to everyone who reads the message. Resolving on the server
  would add reads to every history page and stream batch. The client already holds the rooms the
  person can open (the room directory), so it names those and shows the rest as `#no-access`.
  The API reads nothing extra, and a deleted room reads the same as a closed one, which reveals
  nothing about it.
- **One suggestion surface.** The old bar above the composer is gone. `$` and `#` work like `@`,
  and the keyword offer is a single pill in the toolbar's free space, so the composer never grows.
- **JSON column on `chat_messages` (`pings TEXT`)** for market snapshots: no extra rows, tables or
  indexes, within the read and write budgets (`tests/harness/stream-reads.test.mjs`).
- **Best effort market lookup.** Posting never fails when market data is missing: unlisted or
  unresolved tokens render as plain text, and a missing price is left out, not zero.

## Acceptance criteria

- [x] `$` opens a market list like `@`; choosing one inserts an atomic `$<INSTRUMENT_ID>` token.
- [x] Naming a token in passing offers it in the toolbar; taking it pings in place, dismissing
      keeps the text.
- [x] Sent market pings snapshot the price on the server and show as chips to every participant;
      clicking one switches the chart.
- [x] `#` lists every room the person can open; sent room pings open the room on click.
- [x] Someone outside a pinged private room sees `#no-access` and never its name.
- [x] Editing keeps room pings and market snapshots; deleting clears them.
- [x] `pnpm check`, `pnpm build` and the chat browser tests pass on desktop and phone.

## Steps

- [x] Market pings: migration, Rust parsing and snapshots, contracts, chips (2026-12-11)
- [x] `market` kind and channel icons in `mention-input`; `channels`, `markets` and draft
      `mentions` in `ChatComposer`
- [x] Room pings: serialize by id, name per reader, edit, copy and reply previews
- [x] Toolbar pill and `#` / `$` buttons replace the prompt bar
- [x] Chip and hover card styling; Era style chips for every kind, in messages and composer
- [x] Notification excerpts quote room pings as `#room`
- [x] Unit and browser tests, docs

## Validation

| Command                                     | Result                               |
| ------------------------------------------- | ------------------------------------ |
| `cargo test --lib chat::`                   | Passed                               |
| `pnpm test:web` (`tests/chat.test.ts`)      | Passed                               |
| `pnpm check`                                | Passed                               |
| `pnpm build`                                | Passed                               |
| `pnpm smoke tests/e2e/chat-actions.spec.ts` | Passed, 6 tests on desktop and phone |

## Remaining risks

- Snapshot prices reflect the moment of posting (or of adding the ping in an edit).
- A public room past the directory's 200 listed rooms reads as `#no-access` until listed.
- Moderation screens show a room ping's raw `<#room id>`.
- One and two letter tickers and common English words need an explicit `$` (`$OP`, `$S`).
