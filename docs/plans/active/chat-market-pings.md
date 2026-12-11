# Chat token pings with snapshot prices

Owner: Dexera maintainers | Reviewed: 2026-12-11

## Objective

Improve chat rooms in the trading terminal so that typing crypto keywords (such as `"Btc will improve right?"` or `"$eth"`) optionally prompts the person to ping a matching listed market (perpetual first, plus spot if listed). When accepted, the keyword becomes an inline `$<INSTRUMENT_ID>` token, the API snapshots that market's current price when the message is posted, the sent message renders an inline clickable chip showing the asset logo, symbol and snapshot price, and clicking the chip switches the terminal's chart to that market.

### Scope

- **In scope:**
  - Rust API: parse up to 5 distinct `$<INSTRUMENT_ID>` pings from chat messages, snapshot `last` price and 24h change from `MarketData::last_prices` at post time (and preserve existing snapshots / resolve newly added ones on edit), store as JSON in `chat_messages.pings` (`0012_chat_market_pings.sql`), expose `pings: Vec<MarketPing>` on `RoomMessage`, clear on delete and moderator removal.
  - Contracts: regenerate OpenAPI, TypeScript types, validators and `API_LIMITS.room_message_pings`.
  - Frontend:
    - Pass `catalog` and `onSelectInstrument` from `Terminal` to `RoomsChat` → `RoomConversation` → `MessageView`.
    - Keyword detection in the composer draft (case-insensitive listed symbols, full asset names, and explicit `$SYMBOL` / `$NAME` / `$ID` cashtags, avoiding common English words, `@mentions` and URLs).
    - Non-intrusive dismissible prompt bar above the composer offering matching listed markets (perpetual first, then spot); clicking replaces the matched keyword span in place with `$<INSTRUMENT_ID>` while preserving caret and `@mentions`.
    - Inline clickable chip in `MessageView` showing a 16px `MarketLogo`, short market label and formatted snapshot price (with full market name, 24h change and "Open chart" in an Arc `Tooltip`); clicking switches the chart to that market (and scrolls the chart into view on phone layouts).
  - Tests: Rust unit + integration tests, API client tests, web unit tests, and Playwright browser tests (desktop and phone).
- **Out of scope:**
  - Live-updating prices on historical chat messages (snapshot at send time was chosen by the owner).
  - AI assistant ("Era") chat composer changes.
  - Ping notifications or chat simulation generating `$<INSTRUMENT_ID>` pings.

## Context and sources

- Owner request and design choices (2026-12-11): snapshot price at send time, inline clickable chip in the message, and offering perpetual + spot markets when both are listed.
- [Chat rooms plan](../completed/chat-rooms.md)
- [Backend and contracts](../../engineering/backend.md)
- [Frontend and UI](../../engineering/frontend.md)
- [UI sources](../../../apps/web/UI-SOURCES.md)
- [Workers Paid budgets](../../engineering/deployment.md#plan-and-budgets)

## Decisions

- **Plain-text canonical token (`$BTC-PERP`).** Storing `$<INSTRUMENT_ID>` in `message.body` keeps copy-paste, reply excerpts, mention notifications, moderation context and `InlineEdit` human-readable and unambiguous between perpetual (`$BTC-PERP`) and spot (`$BTC-USDC`), while never colliding with dollar figures (`$94,250`) or `@username` mentions.
- **JSON column on `chat_messages` (`pings TEXT`).** Keeping snapshots in a nullable JSON column on `chat_messages` adds zero extra D1 row reads to `CHANGED_MESSAGES` or `message_query!()`, zero extra tables or indexes, and stays strictly within Workers Paid read/write budgets (`tests/harness/stream-reads.test.mjs`).
- **Best-effort market lookup.** Posting or editing a chat message never fails if `MARKET_DATA` is unconfigured or temporarily failing: unresolved or unlisted `$<INSTRUMENT_ID>` tokens simply produce no `MarketPing` entry and render as plain text. If a listed market's price cannot be read at send time, `price` is omitted rather than fabricated as zero.
- **Bounded per message.** At most `MAX_MARKET_PINGS` (5) distinct markets per message, resolved in one `MarketData::last_prices` batch (reusing per-isolate caches with zero candle fetches or `MARKET_DB` writes).
- **Optional prompt bar above the composer.** Because users often keep typing after naming a token (`"Btc will improve right?"`), a dismissible prompt bar above the composer (matching `.replyBar`) stays available across the whole sentence without blocking Enter or forcing a ping.

## Acceptance criteria

- [ ] Typing a crypto keyword such as `"Btc will improve right?"` in a chat room shows a dismissible prompt offering matching listed markets (perpetual first, then spot if listed).
- [ ] Accepting a prompt replaces the matched keyword with `$<INSTRUMENT_ID>` in place; ignoring or dismissing it sends plain text with no ping.
- [ ] Sending a message with `$<INSTRUMENT_ID>` snapshots the market's price on the server and returns `pings` on `RoomMessage` (including over the live room stream to other participants).
- [ ] Editing a message preserves snapshot prices for pings that remain, drops removed pings, and snapshots newly added ones; deleting a message (by author or moderator) clears `pings`.
- [ ] Rendered messages show each ping as an inline clickable chip with logo, symbol and formatted snapshot price (or symbol alone if price was unavailable), and clicking it switches the terminal chart to that market.
- [ ] Unlisted `$FAKE-PERP` tokens and messages sent without market data render as plain text without failing chat posts.
- [ ] `pnpm check`, `pnpm build`, and chat browser tests pass on desktop and phone.

## Steps

- [x] Create execution plan and D1 migration (`0012_chat_market_pings.sql`)
- [x] Implement Rust backend parsing, snapshot resolution, D1/memory persistence and tests
- [x] Regenerate API contracts (`pnpm contracts:generate`) and update client tests
- [x] Add composer keyword detection, `replaceRange` handle and prompt bar
- [x] Render inline clickable market ping chips in `MessageView` and wire chart navigation
- [x] Add unit and browser tests, update docs, and run checks and build

## Validation

| Command                                     | Result                                                                                                                                                                                                                                                                |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm contracts:generate`                   | Regenerated OpenAPI, `reads.json`, TS contract types and validators (`MarketPing`, `pings` field)                                                                                                                                                                     |
| `pnpm check`                                | Passed: Biome, Prettier, architecture boundaries, docs, typecheck, 126 harness tests (including `stream-reads` and `chat-moderation`), 38 API client tests, `cargo fmt`, contracts check, Clippy (native + wasm32), Rust unit & integration tests, and web unit tests |
| `pnpm build`                                | Passed: Rust Worker wasm bundle and Next.js production build                                                                                                                                                                                                          |
| `pnpm smoke tests/e2e/chat-actions.spec.ts` | Blocked locally while `pnpm dev` held workspace inspector port `16474`; E2E test added in `tests/e2e/chat-actions.spec.ts` for desktop and phone                                                                                                                      |

## Remaining risks

- Snapshot prices reflect the price when the message was posted (or when a ping was added in an edit), not current market prices.
- Very short 1–2 letter tickers and common English words require an explicit `$` prefix (e.g. `$OP`, `$S`) to avoid false prompts during ordinary conversation.
